package storage

import (
	"strings"
	"testing"
)

func TestUnusedImagesProtectArchivedChatsAndGroupTags(t *testing.T) {
	s := openTest(t, t.TempDir())
	project, _ := fixture(t, s)
	first := "sha256:" + strings.Repeat("a", 64)
	second := "sha256:" + strings.Repeat("b", 64)
	third := "sha256:" + strings.Repeat("c", 64)
	for tag, id := range map[string]string{"saved": first, "old": second, "new": second, "middle": third} {
		must(t, s.RememberDevcontainer(ctx, tag, DevcontainerImage{Tag: tag, ID: id}))
	}
	_, err := s.db.Exec(`UPDATE devcontainer_images SET last_used=CASE tag WHEN 'old' THEN 1 WHEN 'middle' THEN 2 ELSE 3 END`)
	must(t, err)
	c, err := s.CreateChatRequestWithImage(ctx, project.ID, "Pinned", ChatImage{Digest: image, HarnessVersion: "1.2.27", Prepare: true, Discover: true}, "req", "hello", nil, nil, nil, nil)
	must(t, err)
	a, err := s.AcceptMessage(ctx, c.ID, "req", "hello")
	must(t, err)
	p, err := s.Preparation(ctx, c.ID)
	must(t, err)
	must(t, s.PinPreparedImage(ctx, c.ID, p.Attempt, LocalImagePrefix+first, strings.Repeat("1", 40), ""))
	must(t, s.Transition(ctx, c.ID, a.Message.ID, Failed, "setup failed"))
	yes, revision := true, int64(0)
	_, err = s.OrganizeChat(ctx, c.ID, ChatOrganization{Archived: &yes, Revision: &revision})
	must(t, err)
	images, err := s.UnusedDevcontainers(ctx)
	must(t, err)
	if len(images) != 2 || images[0].ID != third || images[1].ID != second || len(images[1].Tags) != 2 || images[1].LastUsed.UnixMilli() != 3 {
		t.Fatalf("unexpected cleanup candidates: %+v", images)
	}
}
