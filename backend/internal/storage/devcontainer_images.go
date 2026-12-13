package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// DevcontainerImage records a successful local build. Its tag belongs to
// this installation. Only the immutable ID identifies the image to run.
type DevcontainerImage struct {
	Tag, ID, BaseID, Revision string
}

func (s *Store) CachedDevcontainer(ctx context.Context, key string) (DevcontainerImage, error) {
	var image DevcontainerImage
	err := s.db.QueryRowContext(ctx, `SELECT tag,image_id,base_id,revision FROM devcontainer_images
 WHERE cache_key=? ORDER BY last_used DESC,rowid DESC LIMIT 1`, key).Scan(&image.Tag, &image.ID, &image.BaseID, &image.Revision)
	if errors.Is(err, sql.ErrNoRows) {
		return DevcontainerImage{}, nil
	}
	return image, err
}

// RememberDevcontainer records a build or refreshes its last use after Docker
// verified the image. Never reassign a build's tag to a different image.
func (s *Store) RememberDevcontainer(ctx context.Context, key string, image DevcontainerImage) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO devcontainer_images(tag,cache_key,image_id,base_id,revision,last_used) VALUES (?,?,?,?,?,?)
 ON CONFLICT(tag) DO UPDATE SET last_used=excluded.last_used
 WHERE image_id=excluded.image_id AND cache_key=excluded.cache_key`,
		image.Tag, key, image.ID, image.BaseID, image.Revision, time.Now().UnixMilli())
	return err
}

func (s *Store) ForgetDevcontainer(ctx context.Context, tag, id string) error {
	_, err := s.db.ExecContext(ctx, "DELETE FROM devcontainer_images WHERE tag=? AND image_id=?", tag, id)
	return err
}

// Local builds may have no registry manifest. This non-routable name
// preserves the immutable Docker ID and prevents registry pulls.
const LocalImagePrefix = "local.invalid/flora-agent@"

type UnusedImage struct {
	ID       string
	Tags     []string
	LastUsed time.Time
}

// UnusedDevcontainers includes all tags for each distinct image, oldest use
// first. Stopped, failed and archived chats retain their images. The caller
// must exclude new image selections until Docker cleanup has finished.
func (s *Store) UnusedDevcontainers(ctx context.Context) ([]UnusedImage, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT image_id,json_group_array(tag),max(last_used)
 FROM devcontainer_images
 WHERE ? || image_id NOT IN (
   SELECT image_digest FROM chats
   UNION SELECT image FROM chat_preparation WHERE image IS NOT NULL
 )
 GROUP BY image_id ORDER BY max(last_used),image_id`, LocalImagePrefix)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var images []UnusedImage
	for rows.Next() {
		var image UnusedImage
		var tags string
		var used int64
		if err := rows.Scan(&image.ID, &tags, &used); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(tags), &image.Tags); err != nil {
			return nil, err
		}
		image.LastUsed = time.UnixMilli(used)
		images = append(images, image)
	}
	return images, rows.Err()
}
