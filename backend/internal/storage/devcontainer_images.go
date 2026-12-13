package storage

import (
	"context"
	"database/sql"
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
