package docker

import (
	"context"
	"errors"
	"log/slog"
	"regexp"
	"sync"
	"time"

	"github.com/moby/moby/client"
	"github.com/rhizomatous/flora/backend/internal/devcontainer"
	"github.com/rhizomatous/flora/backend/internal/storage"
	"golang.org/x/sys/unix"
)

const (
	unusedImageBudget   = 10 << 30
	unusedImageLifetime = 7 * 24 * time.Hour
	buildSpaceReserve   = 2 << 30
)

var ownedImageTag = regexp.MustCompile(`^flora-devcontainer:[A-Z2-7]{26,}$`)

type imageRetention struct {
	mu        sync.Mutex
	selecting int
	defaultID string
	freeBytes func() (uint64, error)
}

// HoldDevcontainerImages protects image selection through PinPreparedImage.
// Multiple chats may select or build concurrently. Cleanup requires an
// exclusive interval in which no other chat can acquire a candidate.
func (c *Client) HoldDevcontainerImages() func() {
	r := &c.retention
	r.mu.Lock()
	r.selecting++
	r.mu.Unlock()
	return func() {
		r.mu.Lock()
		r.selecting--
		r.mu.Unlock()
	}
}

// StartDevcontainerCleanup runs after cache initialization and before serving
// chats. Stop the worker before closing either the store or Docker client.
func (c *Client) StartDevcontainerCleanup(parent context.Context, defaultID string) func() {
	ctx, cancel := context.WithCancel(parent)
	c.retention.defaultID = defaultID
	info, err := c.sdk.Info(ctx, client.InfoOptions{})
	if err == nil && info.Info.DockerRootDir != "" {
		c.retention.freeBytes = func() (uint64, error) {
			var stat unix.Statfs_t
			err := unix.Statfs(info.Info.DockerRootDir, &stat)
			return stat.Bavail * uint64(stat.Bsize), err
		}
	} else {
		slog.Warn("Docker storage path unavailable for disk space checks")
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		for {
			c.cleanupImages(ctx, false)
			select {
			case <-ticker.C:
			case <-ctx.Done():
				return
			}
		}
	}()
	return func() { cancel(); <-done }
}

func (c *Client) lowDisk() bool {
	if c.retention.freeBytes == nil {
		return false
	}
	free, err := c.retention.freeBytes()
	if err != nil {
		slog.Warn("Could not measure free space on Docker filesystem", "error", err)
		return false
	}
	return free < buildSpaceReserve
}

// Only a cache miss needs space for a new build. Remeasure after cleanup
// because shared layers may free fewer bytes than the reported image sizes.
func (c *Client) checkBuildSpace(ctx context.Context) error {
	if c.lowDisk() {
		c.cleanupImages(ctx, true)
		if c.lowDisk() {
			return devcontainer.ErrLowDiskSpace
		}
	}
	return ctx.Err()
}

func (c *Client) cleanupImages(parent context.Context, beforeBuild bool) {
	r := &c.retention
	r.mu.Lock()
	defer r.mu.Unlock()
	// A caller about to build has already missed the cache and holds no
	// result. Any other selection could be about to pin an image.
	if r.selecting > 1 || (r.selecting > 0 && !beforeBuild) {
		return
	}
	ctx, cancel := context.WithTimeout(parent, time.Minute)
	defer cancel()
	if err := c.pruneUnused(ctx, time.Now()); err != nil && parent.Err() == nil {
		slog.Warn("Devcontainer image cleanup incomplete", "error", err)
	}
}

func (c *Client) pruneUnused(ctx context.Context, now time.Time) error {
	images, err := c.imageStore.UnusedDevcontainers(ctx)
	if err != nil {
		return err
	}
	// Docker reports logical image sizes. Count each ID once even when
	// several builds share it. Distinct images may still share layers.
	sizes := make(map[string]int64)
	var total int64
	for _, image := range images {
		if image.ID == c.retention.defaultID || !imageIDPattern.MatchString(image.ID) {
			continue
		}
		img, err := c.sdk.ImageInspect(ctx, image.ID)
		if IsNotFound(err) {
			for _, tag := range image.Tags {
				if err := c.imageStore.ForgetDevcontainer(ctx, tag, image.ID); err != nil {
					return err
				}
			}
			continue
		}
		if err != nil {
			return err
		}
		if img.ID != image.ID {
			continue
		}
		sizes[image.ID] = img.Size
		total += img.Size
	}
	var failures error
	for _, image := range images {
		size, ok := sizes[image.ID]
		if !ok {
			continue
		}
		if total <= unusedImageBudget && now.Sub(image.LastUsed) < unusedImageLifetime && !c.lowDisk() {
			break
		}
		if err := c.removeUnused(ctx, image); err != nil {
			failures = errors.Join(failures, err)
			continue
		}
		total -= size
	}
	return failures
}

// Never force removal or prune parent layers. A tag that disappeared or
// moved to another image no longer belongs to the recorded build.
func (c *Client) removeUnused(ctx context.Context, image storage.UnusedImage) error {
	for _, tag := range image.Tags {
		if !ownedImageTag.MatchString(tag) {
			continue
		}
		img, err := c.sdk.ImageInspect(ctx, tag)
		if err == nil && img.ID == image.ID {
			_, err = c.sdk.ImageRemove(ctx, tag, client.ImageRemoveOptions{})
		}
		if err != nil && !IsNotFound(err) {
			return err
		}
		if err := c.imageStore.ForgetDevcontainer(ctx, tag, image.ID); err != nil {
			return err
		}
	}
	return nil
}
