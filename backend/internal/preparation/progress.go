// Package preparation carries optional, ordered progress from the machine
// startup calls to the turn that owns them.
package preparation

import "context"

type key struct{}
type Reporter func(stage, output string)

// WithReporter installs a synchronous observer for this preparation only.
// Call Report serially and finish reporting before returning to the caller.
func WithReporter(ctx context.Context, report Reporter) context.Context {
	return context.WithValue(ctx, key{}, report)
}

// Report starts a step, or replaces the current step's output with a bounded tail.
func Report(ctx context.Context, stage, output string) {
	if report, ok := ctx.Value(key{}).(Reporter); ok && ctx.Err() == nil {
		report(stage, output)
	}
}
