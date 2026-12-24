package chat

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"maps"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/rhizomatous/flora/backend/internal/devcontainer"
	"github.com/rhizomatous/flora/backend/internal/preparation"
	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/redaction"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type Provisioner interface {
	Identity() (string, string)
	ModelMetadata(context.Context, storage.Credentials, string) (json.RawMessage, error)
	CommandMetadata(context.Context, storage.Credentials, string) (json.RawMessage, error)
	Start(context.Context, string) (provisioning.Endpoint, error)
	Endpoint(context.Context, string) (provisioning.Endpoint, error)
	BeginActivity(string)
	EndActivity(string)
}

type Service struct {
	Devcontainers           *devcontainer.Resolver
	models                  modelCache
	AutomationBeforeStop    func(context.Context, string) error
	Store                   *storage.Store
	provisioner             Provisioner
	ctx                     context.Context
	usageMu                 sync.Mutex
	usageRetryInterval      time.Duration
	turnMu                  sync.Mutex
	turns                   map[string]*turnActivity
	promptAdmissionTimeout  time.Duration
	promptCompletionTimeout time.Duration
	questionPollInterval    time.Duration
	questionPollTimeout     time.Duration
	operations              sync.Map
	regenerating            sync.Map
	wakes                   sync.Map
	jobs                    map[string]*turnJob
}

func New(ctx context.Context, store *storage.Store, p Provisioner) *Service {
	return &Service{usageRetryInterval: time.Minute, Store: store, provisioner: p, ctx: ctx, turns: map[string]*turnActivity{}, jobs: map[string]*turnJob{}, promptAdmissionTimeout: 30 * time.Second, promptCompletionTimeout: 30 * time.Second, questionPollInterval: time.Second, questionPollTimeout: 3 * time.Second}
}

func (s *Service) Create(ctx context.Context, project, title, requestID, text string, attachments ...string) (storage.Chat, error) {
	return s.CreateWithExecution(ctx, project, title, requestID, text, nil, attachments...)
}

func (s *Service) CreateWithExecution(ctx context.Context, project, title, requestID, text string, selection *storage.Execution, attachments ...string) (storage.Chat, error) {
	return s.CreateWithBranches(ctx, project, title, requestID, text, selection, nil, attachments...)
}

// CreateWithBranches expects GitHub access and effective branches to be validated
// before the first reservation. Retries use their saved input without revalidation.
func (s *Service) CreateWithBranches(ctx context.Context, project, title, requestID, text string, selection *storage.Execution, branches map[string]string, attachments ...string) (storage.Chat, error) {
	return s.CreateWithContext(ctx, project, title, requestID, text, selection, branches, nil, attachments...)
}
func (s *Service) CreateWithContext(ctx context.Context, project, title, requestID, text string, selection *storage.Execution, branches map[string]string, references []storage.ContextReference, attachments ...string) (storage.Chat, error) {
	return s.CreateWithEnvironment(ctx, project, title, requestID, text, selection, branches, references, nil, "", attachments...)
}
func (s *Service) CreateWithEnvironment(ctx context.Context, project, title, requestID, text string, selection *storage.Execution, branches map[string]string, references []storage.ContextReference, environment []storage.EnvironmentChange, choice storage.ImageChoice, attachments ...string) (storage.Chat, error) {

	if s.provisioner == nil {
		return storage.Chat{}, errors.New("chat runtime is not configured")
	}
	if (title != "" && strings.TrimSpace(title) == "") || len(title) > 200 {
		return storage.Chat{}, storage.ErrInvalid
	}
	digest, harness := s.provisioner.Identity()
	image := storage.ChatImage{Digest: digest, HarnessVersion: harness, Prepare: true, Discover: s.Devcontainers != nil, Choice: choice}
	_, reservedErr := s.Store.ChatRequest(ctx, project, requestID)
	if errors.Is(reservedErr, storage.ErrNotFound) {
		if err := s.requireConnections(ctx); err != nil {
			return storage.Chat{}, err
		}
		if selection != nil {
			if err := s.validateExecution(ctx, *selection, attachments); err != nil {
				return storage.Chat{}, err
			}
		}
		if err := s.checkSelectedAttachments(ctx, project, selection, attachments); err != nil {
			return storage.Chat{}, err
		}
	} else if reservedErr != nil {
		return storage.Chat{}, reservedErr
	}
	c, err := s.Store.CreateChatRequestWithImage(ctx, project, title, image, requestID, text, selection, branches, references, environment, attachments...)
	if err != nil {
		return c, err
	}
	_, err = s.SubmitWithContext(ctx, c.ID, requestID, text, selection, references, attachments...)
	if err != nil {
		return c, err
	}
	return s.Store.Chat(ctx, c.ID)
}

// requireConnections checks prerequisites before reserving a new chat or message.
func (s *Service) requireConnections(ctx context.Context) error {
	c, err := s.Store.Credentials(ctx)
	if err != nil && !errors.Is(err, storage.ErrNotFound) {
		return err
	}
	if c.ProviderKey == "" || c.Model == "" {
		return &ControlError{Reason: "Configure a model provider on the Models page before starting a chat."}
	}
	configured, err := s.Store.GitHubConfigured(ctx)
	if err != nil {
		return err
	}
	if !configured {
		return &ControlError{Reason: "Connect GitHub on the Connections page before starting a chat."}
	}
	return nil
}

func (s *Service) Submit(ctx context.Context, chatID, requestID, text string, attachments ...string) (storage.Acceptance, error) {
	return s.SubmitWithExecution(ctx, chatID, requestID, text, nil, attachments...)
}

func (s *Service) SubmitWithExecution(ctx context.Context, chatID, requestID, text string, selection *storage.Execution, attachments ...string) (storage.Acceptance, error) {
	return s.SubmitWithContext(ctx, chatID, requestID, text, selection, nil, attachments...)
}
func (s *Service) SubmitWithContext(ctx context.Context, chatID, requestID, text string, selection *storage.Execution, references []storage.ContextReference, attachments ...string) (storage.Acceptance, error) {
	unlock := s.lockOperation(chatID)
	defer unlock()
	if s.provisioner == nil {
		return storage.Acceptance{}, errors.New("chat runtime is not configured")
	}
	c, err := s.Store.Chat(ctx, chatID)
	if err != nil {
		return storage.Acceptance{}, err
	}
	if _, err := s.Store.MessageRequest(ctx, chatID, requestID); err == nil {
		return s.Store.AcceptMessageWithContext(ctx, chatID, requestID, text, selection, references, attachments...)
	} else if !errors.Is(err, storage.ErrNotFound) {
		return storage.Acceptance{}, err
	}
	if err := s.requireConnections(ctx); err != nil {
		return storage.Acceptance{}, err
	}
	if c.ActiveMessageID != "" || c.Status == storage.Working || c.Status == storage.Waiting {
		return storage.Acceptance{}, storage.ErrActive
	}
	effective := c.Execution
	if selection != nil {
		effective = *selection
	}
	if effective.Model != "" {
		if err := s.validateExecution(ctx, effective, attachments, chatID); err != nil {
			return storage.Acceptance{}, err
		}
	}
	if err := s.checkSelectedAttachments(ctx, c.ProjectID, &effective, attachments, chatID); err != nil {
		return storage.Acceptance{}, err
	}
	if c.ActiveMessageID == "" {
		if err := s.quiesce(ctx, chatID); err != nil {
			return storage.Acceptance{}, err
		}
		if reason := s.ContinuationBlock(ctx, c); reason != "" {
			return storage.Acceptance{}, &ControlError{Reason: reason}
		}
	}
	compactionModel := effective
	if compactionModel.Model == "" {
		credentials, err := s.Store.Credentials(ctx)
		if err != nil {
			return storage.Acceptance{}, err
		}
		compactionModel = storage.Execution{Provider: credentials.Provider, Model: credentials.Model}
	}
	threshold, err := s.Store.CompactionThreshold(ctx, chatID, compactionModel)
	if err != nil {
		return storage.Acceptance{}, err
	}
	command, err := s.resolveCommand(ctx, chatID, text)
	if err != nil {
		return storage.Acceptance{}, err
	}
	a, err := s.Store.AcceptMessageWithCommand(ctx, chatID, requestID, text, selection, references, command, attachments...)

	if err != nil || a.Duplicate {
		return a, err
	}
	s.launch(chatID, a.Message, c.Status == storage.Stopped, threshold)
	return a, nil
}

// Call under the operation lock after durable admission or explicit retry.
func (s *Service) launch(chatID string, message storage.Message, resume bool, threshold *int64) {
	workerCtx, cancel := context.WithCancel(s.ctx)
	job := &turnJob{cancel: cancel, done: make(chan struct{}), resume: resume, compactionThreshold: threshold}
	s.turnMu.Lock()
	s.jobs[chatID] = job
	s.turnMu.Unlock()
	go func() {
		defer func() {
			s.turnMu.Lock()
			job.finished = true
			close(job.done)
			s.turnMu.Unlock()
		}()
		defer cancel()
		s.run(workerCtx, chatID, message, job)
	}()
}

func (s *Service) transition(chatID, messageID string, status storage.Status, reason string) error {
	return s.Store.Transition(s.ctx, chatID, messageID, status, reason)
}

func (s *Service) run(ctx context.Context, chatID string, message storage.Message, job *turnJob) {
	fail := func(reason string) {
		if ctx.Err() == nil {
			_ = s.transition(chatID, message.ID, storage.Failed, reason)
		}
	}
	c, err := s.Store.Chat(ctx, chatID)
	if err != nil {
		return
	}
	credentials, err := s.Store.ProviderCredentials(ctx, c.Execution)
	if err != nil {
		fail("Check the saved GitHub connection and model provider.")
		return
	}
	if credentials.ProviderKey == "" || credentials.Model == "" {
		fail("Configure a model provider on the Models page before starting a chat.")
		return
	}
	configured, connectionErr := s.Store.GitHubConfigured(ctx)
	if connectionErr != nil || !configured {
		fail("Connect GitHub on the Connections page before starting a chat.")
		return
	}
	var prep *storage.Preparation
	if c.SessionID == "" {
		prep, err = s.Store.Preparation(ctx, c.ID)
		if err != nil {
			fail("Could not load environment preparation.")
			return
		}
		if prep != nil && prep.Outcome == "running" && prep.MessageID == message.ID {
			ctx = s.progressContext(ctx, c.ID, prep)
			if c.ImagePending {
				if err = s.selectImage(ctx, c, prep); err != nil {
					fail(err.Error())
					return
				}
				c, err = s.Store.Chat(ctx, chatID)
				if err != nil || c.ImagePending {
					fail("Could not load the prepared image.")
					return
				}
			}
		} else {
			prep = nil
		}
	}
	var endpoint provisioning.Endpoint
	if c.ContainerID == "" || c.SessionID == "" || job.resume {
		if prep != nil {
			preparation.Report(ctx, "Starting machine", "")
		} else {
			_ = s.transition(chatID, message.ID, storage.Working, "Preparing checkout and setup")
		}
		monitorCtx, stopMonitor := context.WithCancel(ctx)
		monitorDone := make(chan struct{})
		go func() { defer close(monitorDone); s.captureSetup(monitorCtx, chatID, credentials.ProviderKey) }()
		endpoint, err = s.provisioner.Start(ctx, chatID)
		stopMonitor()
		<-monitorDone
	} else {
		// Never rotate access while existing git/gh commands may be running.
		endpoint, err = s.provisioner.Endpoint(ctx, chatID)
		var ended *provisioning.ExecutionEndedError
		if errors.As(err, &ended) {
			// This path is reached only for newly accepted, explicit user input.
			endpoint, err = s.provisioner.Start(ctx, chatID)
		}
	}
	if err != nil {
		var capacity *provisioning.CapacityError
		var setup *provisioning.SetupError
		var dependency *provisioning.DependencyError
		var runtimeStart *provisioning.RuntimeStartError
		var stopped *provisioning.StoppedError
		switch {
		case errors.As(err, &dependency):
			fail(dependency.Error() + " No message was delivered.")
		case errors.As(err, &runtimeStart):
			fail(runtimeStart.Error() + " Check the pinned agent image and Docker logs. No message was delivered.")
		case errors.As(err, &stopped):
			fail(stopped.Error() + " Check Docker memory limits and host logs. No message was delivered.")
		case errors.As(err, &capacity):
			fail(capacity.Error() + ". No message was delivered.")
		case errors.As(err, &setup):
			fail(setup.Error() + ". No message was delivered.")
		default:
			fail("Machine unavailable. Check Docker socket permissions, host disk space, machine resource limits, checkout and setup activity. Run dependency checks on Settings / System. No message was delivered.")
		}
		return
	}
	if ctx.Err() != nil {
		return
	}
	if prep != nil {
		prep.Outcome = "ready"
		prep.Ended = time.Now().UnixMilli()
		if err = s.Store.SavePreparation(ctx, chatID, prep); err != nil {
			fail("Could not save environment preparation.")
			return
		}
		_ = s.transition(chatID, message.ID, storage.Working, "Starting agent")
	}
	activity := &turnActivity{provisioner: s.provisioner, containerID: endpoint.ContainerID, messageID: message.ID, questions: map[string]bool{}}
	s.turnMu.Lock()
	s.provisioner.BeginActivity(endpoint.ContainerID)
	s.turns[chatID] = activity
	s.turnMu.Unlock()
	// Join capture and release this activity before starting read-only recovery.
	var recoverPrompt bool
	defer func() {
		if recoverPrompt && ctx.Err() == nil {
			s.observeRecovery(ctx, c)
		}
	}()
	keepActivity := false
	defer func() {
		if !keepActivity && ctx.Err() == nil {
			s.endTurnActivity(chatID, activity)
		}
	}()
	rt := newRuntime(endpoint)
	defer rt.client.CloseIdleConnections()
	if reason, err := s.checkMCPs(ctx, rt, chatID); err != nil || reason != "" {
		if reason == "" {
			reason = "MCP configuration unavailable."
		}
		fail(reason + " No message was delivered.")
		return
	}
	setupCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	if c.SessionID != "" {
		var statuses map[string]struct {
			Type string `json:"type"`
		}
		if err := rt.call(setupCtx, "GET", "/session/status", nil, &statuses); err != nil || rt.endpoint.V2 && len(statuses) != 0 || (statuses[c.SessionID].Type != "" && statuses[c.SessionID].Type != "idle") {
			cancel()
			if ctx.Err() == nil {
				_ = s.transition(chatID, message.ID, storage.Waiting, "Existing agent execution could not be confirmed idle. No new message was delivered. Interrupt current work or stop the machine before continuing.")
			}
			return
		}
	}
	// Installation settings enter the container before boot. Runtime config
	// mutation writes project config, which this pinned image deliberately ignores.
	var configuration struct {
		Model string `json:"model"`
	}
	err = rt.call(setupCtx, "GET", "/config", nil, &configuration)
	if err == nil && !strings.HasPrefix(configuration.Model, credentials.Provider+"/") {
		err = errors.New("runtime provider differs from saved chat")
	}
	if err == nil && c.SessionID == "" {
		var session struct {
			ID string `json:"id"`
		}
		// OpenCode names untitled sessions from the first user message.
		input := map[string]string{"title": c.Title}
		if endpoint.V2 {
			if pending, _ := s.Store.ChatTitlePending(setupCtx, chatID, message.ID); pending {
				delete(input, "title")
			}
		}
		err = rt.call(setupCtx, "POST", "/session", input, &session)
		if err == nil && session.ID == "" {
			err = errors.New("missing session identity")
		}
		if err == nil {
			err = s.Store.BindRuntime(ctx, chatID, endpoint.ContainerID, session.ID)
			c.SessionID = session.ID
		}
	}
	cancel()
	if err != nil {
		fail("OpenCode configuration or session failed. No message was delivered.")
		return
	}
	execution := storage.MessageExecution(message)
	if execution.Model == "" {
		execution = c.Execution
		if execution.Model == "" {
			execution = storage.Execution{Provider: credentials.Provider, Model: credentials.Model}
		}
	}
	// V2 can answer /config before the selected provider has loaded.
	// Check the catalog even when using the configured default.
	if rt.endpoint.V2 || configuration.Model != execution.Provider+"/"+execution.Model || execution.Variant != "" {
		checkCtx, checkCancel := context.WithTimeout(ctx, 10*time.Second)
		checkErr := validateRuntimeExecution(checkCtx, rt, execution)
		checkCancel()
		if checkErr != nil {
			fail("The selected model or reasoning effort is unavailable for this agent. No message was delivered. Choose another configuration and send again.")
			return
		}
	}
	compactCtx, compactCancel := context.WithTimeout(ctx, 15*time.Second)
	compactErr := s.applyCompaction(compactCtx, rt, c, execution, job.compactionThreshold)
	compactCancel()
	if compactErr != nil {
		fail("The saved compaction threshold could not be applied. No message was delivered. Restore the agent default in Context or retry.")
		return
	}
	selectedCredentials := credentials
	selectedCredentials.Provider, selectedCredentials.Model = execution.Provider, execution.Model
	partsCtx, partsCancel := context.WithTimeout(ctx, 15*time.Second)
	parts, partsErr := s.runtimeParts(partsCtx, rt, message, selectedCredentials)
	partsCancel()
	if partsErr != nil {
		fail("Attachments could not be delivered, or the selected model does not support their content. No message was delivered.")
		return
	}
	var promptID string
	if rt.endpoint.V2 {
		promptID = message.PromptID()
	}
	knownUsers := map[string]bool{}
	seen := map[string][32]byte{}
	savedMessages, err := s.Store.Messages(ctx, chatID)
	if err != nil {
		fail("Could not read saved message links. No message was delivered.")
		return
	}
	for _, saved := range savedMessages {
		if saved.Role == "user" {
			knownUsers[saved.RuntimeMessageID] = true
		} else if saved.RuntimeMessageID != "" {
			seen[saved.RuntimeMessageID] = sha256.Sum256(saved.Payload)
		}
	}
	// Only commands and legacy runtimes need a baseline of unfamiliar users.
	if promptID == "" {
		var priorHistory []runtimeMessage
		historyCtx, historyCancel := context.WithTimeout(ctx, 10*time.Second)
		err = rt.call(historyCtx, "GET", sessionPath(c.SessionID)+"/message", nil, &priorHistory)
		historyCancel()
		if err != nil {
			fail("Could not read existing agent context. No message was delivered.")
			return
		}
		for _, prior := range priorHistory {
			if prior.Info.Role == "user" {
				knownUsers[prior.Info.ID] = true
			}
		}
	}
	var runtimeID string
	turnCtx, stopCapture := context.WithCancel(ctx)
	defer stopCapture()
	ready := make(chan error, 1)
	captureErrors := make(chan error, 1)
	var runtimeFailure atomic.Bool
	var runtimeAccepted atomic.Bool
	var captureReady <-chan error
	captureDisconnected := false
	priorUsers := maps.Clone(knownUsers)
	secrets := redaction.Values(ctx, s.Store, chatID, endpoint.Password, endpoint.ProviderKey)
	captureEvent := func(kind string, payload json.RawMessage) error {
		if endpoint.V2 && kind == "session.renamed" {
			s.captureTitle(turnCtx, chatID, message.ID, payload, secrets)
			return nil
		}
		// Persist complete part snapshots rather than text fragments. Separate
		// deltas could expose a credential split across multiple observations.
		if kind == "message.part.delta" {
			return nil
		}
		clean := redaction.JSON(payload, secrets...)
		if err := s.Store.AppendActivity(turnCtx, chatID, rand.Text(), "runtime."+kind, clean); err != nil {
			return err
		}
		if kind == "session.error" {
			runtimeFailure.Store(true)
		}
		var event runtimeEvent
		_ = json.Unmarshal(payload, &event)
		info := event.Properties.Info
		matches := info.ID == promptID
		if promptID == "" {
			matches = !priorUsers[info.ID]
		}
		if kind == "question.asked" && event.Properties.ID != "" || kind == "message.updated" && info.Role == "user" && matches {
			runtimeAccepted.Store(true)
		}
		return s.runtimeActivity(chatID, activity, kind, payload)
	}
	startCapture := func(ready chan error) {
		captureReady = ready
		captureErrors = make(chan error, 1)
		result := captureErrors
		go func() {
			result <- rt.stream(turnCtx, c.SessionID, ready, captureEvent, func(session, kind string, payload json.RawMessage) error {
				if kind == "message.part.delta" {
					return nil
				}
				return s.Store.CaptureSubagentEvent(turnCtx, chatID, session, kind, redaction.JSON(payload, secrets...))
			})
		}()
	}
	startCapture(ready)
	defer func() {
		stopCapture()
		if captureErrors != nil {
			<-captureErrors
		}
	}()
	if err := <-ready; err != nil {
		fail("Could not connect activity capture. No message was delivered.")
		return
	}
	captureReady = nil
	_ = s.transition(chatID, message.ID, storage.Working, "Delivering message to OpenCode")
	result := make(chan error, 1)
	promptDone := make(chan struct{})
	promptCtx, cancelPrompt := context.WithCancel(turnCtx)
	defer func() { cancelPrompt(); <-promptDone }()
	admission := time.NewTimer(s.promptAdmissionTimeout)
	defer admission.Stop()
	admissionDeadline := admission.C
	completion := time.NewTimer(time.Hour)
	completion.Stop()
	defer completion.Stop()
	var completionDeadline <-chan time.Time
	var completed bool
	transportCanceled := false
	var wasQueued bool
	var unreadableSince time.Time
	job.attempted.Store(true)
	go func() {
		defer close(promptDone)
		if rt.endpoint.V2 {
			result <- rt.submitV2(promptCtx, c.SessionID, execution, message, parts)
			return
		}
		var response runtimeMessage
		route := sessionPath(c.SessionID) + "/message"
		input := map[string]any{"model": map[string]string{"providerID": execution.Provider, "modelID": execution.Model}, "variant": execution.Variant, "parts": parts}
		if command := storage.MessageCommand(message); command != nil {
			route = sessionPath(c.SessionID) + "/command"
			arguments := command.Arguments
			files := []map[string]string{}
			for _, part := range parts {
				if part["type"] == "text" {
					arguments += "\n\n" + part["text"]
				} else {
					files = append(files, part)
				}
			}
			input = map[string]any{"command": command.Name, "arguments": arguments, "messageID": command.MessageID, "model": execution.Provider + "/" + execution.Model, "variant": execution.Variant, "parts": files}
		}
		err := rt.call(promptCtx, "POST", route, input, &response)
		if err == nil && (response.Info.ID == "" || response.Info.Role != "assistant") {
			err = errors.New("runtime completion response was incomplete")
		}
		result <- err
	}()
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	questionResults := make(chan questionSnapshot, 1)
	questionPollRunning, questionPollFailed := false, false
	var nextQuestionPoll time.Time
	var reconnect <-chan time.Time
	reconnectAttempts := 0
	pollQuestions := func() {
		if questionPollRunning || time.Now().Before(nextQuestionPoll) {
			return
		}
		questionPollRunning = true
		nextQuestionPoll = time.Now().Add(s.questionPollInterval)
		version := activity.questionVersion()
		go func() {
			pollCtx, cancel := context.WithTimeout(turnCtx, s.questionPollTimeout)
			defer cancel()
			questions, err := rt.pendingQuestions(pollCtx)
			questionResults <- questionSnapshot{questions: questions, version: version, err: err}
		}()
	}
	pollQuestions()
	capture := func() (bool, error) {
		snapshotCtx, cancel := context.WithTimeout(turnCtx, 10*time.Second)
		defer cancel()
		failure, err := s.captureHistory(snapshotCtx, rt, c, secrets, message, &runtimeID, &completed, knownUsers, seen)
		if err != nil {
			if unreadableSince.IsZero() {
				unreadableSince = time.Now()
			}
			// A live question may wait indefinitely, but unavailable history capture
			// must not keep its HTTP worker forever. This cancels no runtime tools.
			if time.Since(unreadableSince) >= s.promptAdmissionTimeout {
				cancelPrompt()
				transportCanceled = true
			}
		} else {
			unreadableSince = time.Time{}
		}
		if err == nil && !transportCanceled {
			if runtimeID != "" {
				if wasQueued {
					if current, err := s.Store.Chat(turnCtx, chatID); err == nil && current.StatusReason == queuedPrompt {
						_ = s.transition(chatID, message.ID, storage.Working, "Message delivered to OpenCode")
					}
					wasQueued = false
				}
				runtimeAccepted.Store(true)
			} else if promptID != "" && !runtimeAccepted.Load() {
				if queued, _ := rt.promptQueued(snapshotCtx, c.SessionID, promptID); queued {
					wasQueued = true
					runtimeAccepted.Store(true)
					_ = s.transition(chatID, message.ID, storage.Working, queuedPrompt)
				}
			}
			if runtimeAccepted.Load() && admissionDeadline != nil {
				admission.Stop()
				admissionDeadline = nil
			}
			if completed && completionDeadline == nil {
				completion.Reset(s.promptCompletionTimeout)
				completionDeadline = completion.C
			}
			if !completed && completionDeadline != nil {
				completion.Stop()
				completionDeadline = nil
			}
		}
		return failure, err
	}
	for {
		select {
		case <-ctx.Done():
			return
		case snapshot := <-questionResults:
			questionPollRunning = false
			if snapshot.err != nil {
				if !questionPollFailed {
					_ = s.Store.AppendActivity(turnCtx, chatID, rand.Text(), "question.poll.error", json.RawMessage(`{"reason":"Live questions could not be checked. Existing question waits remain paused."}`))
				}
				questionPollFailed = true
				continue
			}
			questionPollFailed = false
			if waiting, err := s.reconcileQuestions(turnCtx, chatID, c.SessionID, activity, snapshot, secrets); err == nil && waiting {
				runtimeAccepted.Store(true)
			}
		case <-admissionDeadline:
			// The pinned server can buffer headers until a question/turn ends.
			// Bound admission only until a new user record proves acceptance.
			_, _ = capture()
			if !runtimeAccepted.Load() {
				cancelPrompt()
				transportCanceled = true
			}
			admissionDeadline = nil
		case <-completionDeadline:
			// Execution has a saved terminal response but the HTTP exchange has
			// not ended. Cancel only this transport and report uncertainty.
			cancelPrompt()
			transportCanceled = true
			completionDeadline = nil
		case err := <-captureReady:
			if err == nil {
				captureDisconnected = false
			}
			captureReady = nil
		case <-captureErrors:
			// This worker has already been joined. Cancellation may arrive with
			// its result; deferred cleanup must not wait for that result again.
			captureErrors = nil
			if turnCtx.Err() != nil {
				return
			}
			select {
			case err := <-captureReady:
				if err == nil {
					captureDisconnected = false
				}
			default:
			}
			captureReady = nil
			if !captureDisconnected {
				_ = s.Store.AppendActivity(ctx, chatID, rand.Text(), "capture.gap", json.RawMessage(`{"reason":"OpenCode activity stream disconnected. Transient events may be missing; saved message snapshots remain available."}`))
			}
			captureDisconnected = true
			// History cannot reconstruct transient events. Only a successful prompt
			// response together with a saved final snapshot can confirm completion.
			delay := 5 * time.Second
			if reconnectAttempts < 3 {
				reconnectAttempts++
				delay = time.Duration(reconnectAttempts) * 250 * time.Millisecond
			}
			reconnect = time.After(delay)
		case <-reconnect:
			reconnect = nil
			startCapture(make(chan error, 1))
		case err := <-result:
			if ctx.Err() != nil {
				return
			}
			// No callback or reply may resume this turn while its final capture
			// and status are being saved, even if delivery ended uncertainly.
			s.abandonTurn(chatID)
			providerFailure, captureErr := capture()
			var rejected *responseError
			if errors.As(err, &rejected) && rejected.status >= 400 && rejected.status < 500 && rejected.status != 409 {
				fail(rejected.Error() + ". Check the installation model and agent configuration.")
			} else if err != nil || captureErr != nil || runtimeID == "" || (rt.endpoint.V2 && !completed && !providerFailure) {
				if promptID != "" {
					recoverPrompt = true
					return
				}
				keepActivity = true
				_ = s.transition(chatID, message.ID, storage.Waiting, "Agent delivery or completion is uncertain. The accepted message will not be resent. Saved activity may be incomplete.")
			} else if providerFailure || runtimeFailure.Load() {
				fail("The model provider or agent reported an error. Check the saved response, provider key, model access, account quota and billing on the Models page. A rotated provider key applies only to new machines.")
			} else {
				_ = s.completeTurn(s.ctx, c, message.ID, "Turn completed; ready for a follow-up", endpoint, secrets)
			}
			return
		case <-ticker.C:
			current, err := s.Store.Chat(ctx, chatID)
			if err == nil && current.ActiveMessageID != message.ID {
				return
			}
			pollQuestions()
			_, _ = capture()
		}
	}
}

func (s *Service) captureHistory(ctx context.Context, rt *runtime, c storage.Chat, secrets []string, accepted storage.Message, runtimeID *string, completed *bool, knownUsers map[string]bool, seen map[string][32]byte) (bool, error) {
	var history []json.RawMessage
	if err := rt.call(ctx, "GET", sessionPath(c.SessionID)+"/message", nil, &history); err != nil {
		return false, err
	}
	command := storage.MessageCommand(accepted)
	v2Prompt := rt.endpoint.V2 && command == nil
	promptID := accepted.PromptID()
	parents := map[string]bool{}
	if command != nil && !rt.endpoint.V2 {
		// OpenCode adds synthetic user text after a command subtask. The parent
		// agent's summary of that text completes the same accepted turn.
		rootSeen := false
		for _, raw := range history {
			var m runtimeMessage
			if err := json.Unmarshal(raw, &m); err != nil {
				return false, err
			}
			if m.Info.ID == command.MessageID {
				rootSeen = true
				parents[m.Info.ID] = true
			}
			if !rootSeen || m.Info.Role != "user" || len(m.Parts) == 0 {
				continue
			}
			synthetic := true
			for _, part := range m.Parts {
				synthetic = synthetic && part.Type == "text" && part.Synthetic
			}
			if synthetic {
				parents[m.Info.ID] = true
				knownUsers[m.Info.ID] = true
			}
		}
	}
	providerFailure := false
	*completed = false
	var acceptedText string
	var acceptedFiles []string
	if !v2Prompt {
		unknownUsers := 0
		for _, raw := range history {
			var m runtimeMessage
			if err := json.Unmarshal(raw, &m); err != nil {
				return false, err
			}
			if m.Info.Role == "user" && !knownUsers[m.Info.ID] {
				unknownUsers++
			}
		}
		// V2 assigns command IDs and expands the input itself. With one writer
		// per machine, only a single unseen user message can match our command.
		if unknownUsers > 1 {
			return false, errors.New("ambiguous runtime message history")
		}
		if unknownUsers == 1 && command == nil {
			acceptedText = accepted.Text
			var payload struct {
				Attachments []storage.Attachment       `json:"attachments"`
				References  []storage.ContextReference `json:"references"`
			}
			_ = json.Unmarshal(accepted.Payload, &payload)
			for _, ref := range payload.References {
				acceptedText += referenceText(ref, c.Configuration)
			}
			for _, file := range payload.Attachments {
				if file.MIME != "text/plain" {
					a, data, err := s.Store.Attachment(ctx, file.ID)
					if err != nil {
						return false, err
					}
					acceptedFiles = append(acceptedFiles, redaction.Text(a.Name+"\x00"+a.MIME+"\x00data:"+a.MIME+";base64,"+base64.StdEncoding.EncodeToString(data), secrets...))
				}
				if file.MIME == "text/plain" {
					a, data, err := s.Store.Attachment(ctx, file.ID)
					if err != nil {
						return false, err
					}
					acceptedText += "Attached document: " + a.Name + "\n\n" + string(data)
				}
			}
		}
	}
	for _, raw := range history {
		raw = redaction.JSON(raw, secrets...)
		var m runtimeMessage
		if err := json.Unmarshal(raw, &m); err != nil {
			return false, err
		}
		if v2Prompt && m.Info.Role == "user" {
			if promptID != "" && m.Info.ID == promptID && *runtimeID == "" {
				if err := s.Store.LinkRuntimeMessage(ctx, c.ID, accepted.ID, promptID); err != nil {
					return false, err
				}
				*runtimeID = promptID
			}
			continue
		}
		if m.Info.Role == "user" && !knownUsers[m.Info.ID] {
			var text strings.Builder
			var files []string
			for _, part := range m.Parts {
				if part.Type == "file" {
					files = append(files, part.Filename+"\x00"+part.MIME+"\x00"+part.URL)
				}
				if part.Type == "text" {
					text.WriteString(part.Text)
				}
			}
			if command != nil && !rt.endpoint.V2 && m.Info.ID != command.MessageID {
				return false, errors.New("runtime command message identity does not match accepted input")
			}
			if command == nil && (text.String() != redaction.Text(acceptedText, secrets...) || strings.Join(files, "\x01") != strings.Join(acceptedFiles, "\x01")) {
				return false, errors.New("runtime user message does not match accepted input")
			}
			if *runtimeID != "" && *runtimeID != m.Info.ID {
				return false, errors.New("unexpected concurrent runtime user message")
			}
			if err := s.Store.LinkRuntimeMessage(ctx, c.ID, accepted.ID, m.Info.ID); err != nil {
				return false, err
			}
			*runtimeID = m.Info.ID
			knownUsers[m.Info.ID] = true
		}
		if rt.endpoint.V2 && m.Info.Role == "idle" && *runtimeID != "" && m.Info.ParentID == *runtimeID {
			*completed = m.Info.Finish == "succeeded" || m.Info.Finish == "failed"
			providerFailure = m.Info.Finish == "failed"
			continue
		}
		if m.Info.Role != "assistant" {
			continue
		}
		if (m.Info.ParentID == *runtimeID || parents[m.Info.ParentID]) && len(m.Info.Error) > 0 && string(m.Info.Error) != "null" {
			providerFailure = true
		}
		if m.Info.ParentID == *runtimeID || parents[m.Info.ParentID] {
			*completed = m.Info.Time.Completed > 0 && (m.Info.Finish != "" && m.Info.Finish != "tool-calls" || len(m.Info.Error) > 0 && string(m.Info.Error) != "null")
			var runtimeError struct {
				Name string `json:"name"`
			}
			_ = json.Unmarshal(m.Info.Error, &runtimeError)
			// An abort snapshot does not establish that child processes exited.
			if runtimeError.Name == "MessageAbortedError" {
				*completed = false
			}
			for _, part := range m.Parts {
				if part.Type == "tool" && part.State.Status != "completed" && part.State.Status != "error" {
					*completed = false
				}
			}
		}
		hash := sha256.Sum256(raw)
		if seen[m.Info.ID] == hash {
			continue
		}
		var text strings.Builder
		for _, p := range m.Parts {
			if p.Type == "text" {
				text.WriteString(p.Text)
			}
		}
		if err := s.Store.SaveRuntimeMessage(ctx, rand.Text(), storage.Message{ChatID: c.ID, RuntimeMessageID: m.Info.ID, Role: "assistant", Text: text.String(), Provider: m.Info.Provider, Model: m.Info.Model, Payload: raw}); err != nil {
			return false, err
		}
		seen[m.Info.ID] = hash
	}
	return providerFailure, nil
}

type Question struct {
	ID        string          `json:"id"`
	SessionID string          `json:"sessionID"`
	Questions []questionField `json:"questions"`
}

type questionField struct {
	Question string `json:"question"`
	Header   string `json:"header"`
	Multiple bool   `json:"multiple"`
	Custom   *bool  `json:"custom,omitempty"`
	Options  []struct {
		Label       string `json:"label"`
		Description string `json:"description"`
	} `json:"options"`
}

func (s *Service) Questions(ctx context.Context, chatID string) ([]Question, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	c, err := s.Store.Chat(ctx, chatID)
	if err != nil {
		return nil, err
	}
	if c.SessionID == "" || (c.Status != storage.Working && c.Status != storage.Waiting) {
		return []Question{}, nil
	}
	if !s.monitoredTurn(chatID, c.ActiveMessageID) {
		return []Question{}, nil
	}
	e, err := s.provisioner.Endpoint(ctx, chatID)
	if err != nil {
		return nil, errors.New("runtime questions unavailable; saved questions may be stale")
	}
	rt := newRuntime(e)
	defer rt.client.CloseIdleConnections()
	questions, err := rt.pendingQuestions(ctx)
	if err != nil {
		return nil, err
	}
	result := []Question{}
	secrets := redaction.Values(ctx, s.Store, chatID, e.Password, e.ProviderKey)
	for _, q := range questions {
		if q.SessionID == c.SessionID {
			b, _ := json.Marshal(q)
			_ = json.Unmarshal(redaction.JSON(b, secrets...), &q)
			result = append(result, q)
			s.questionActivity(chatID, c.ActiveMessageID, q.ID, false)
		}
	}
	return result, nil
}

// Reply confirms the process-local request still belongs to this chat. A lost
// reply response is uncertain and must not be retried as a fresh question answer.
func (s *Service) Reply(ctx context.Context, chatID, questionID string, answers [][]string) error {
	unlock := s.lockOperation(chatID)
	defer unlock()
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	c, err := s.Store.Chat(ctx, chatID)
	if err != nil {
		return err
	}
	if c.ActiveMessageID == "" {
		return storage.ErrStale
	}
	if !s.monitoredTurn(chatID, c.ActiveMessageID) {
		return &ControlError{Reason: "Question replies are blocked because this turn is no longer being monitored. Interrupt current work or stop the machine before continuing."}
	}
	questions, err := s.Questions(ctx, chatID)
	if err != nil {
		return err
	}
	var question *Question
	for _, q := range questions {
		if q.ID == questionID {
			question = &q
			break
		}
	}
	if question == nil {
		return storage.ErrStale
	}
	if len(answers) != len(question.Questions) {
		return storage.ErrInvalid
	}
	prefs, err := s.Store.Preferences(ctx)
	if err != nil {
		return err
	}
	total := 0
	for i, group := range answers {
		if len(group) == 0 {
			return storage.ErrInvalid
		}
		if !question.Questions[i].Multiple && len(group) != 1 {
			return storage.ErrInvalid
		}
		for _, a := range group {
			total += len(a)
			if total > prefs.MessageBytes || strings.TrimSpace(a) == "" {
				return storage.ErrInvalid
			}
			if question.Questions[i].Custom != nil && !*question.Questions[i].Custom {
				allowed := false
				for _, option := range question.Questions[i].Options {
					if a == option.Label {
						allowed = true
					}
				}
				if !allowed {
					return storage.ErrInvalid
				}
			}
		}
	}
	e, err := s.provisioner.Endpoint(ctx, chatID)
	if err != nil {
		return err
	}
	rt := newRuntime(e)
	defer rt.client.CloseIdleConnections()
	payload, _ := json.Marshal(map[string]any{"question_id": questionID, "answers": answers})
	if err := s.Store.AppendActivity(ctx, chatID, rand.Text(), "question.answer", redaction.JSON(payload, redaction.Values(ctx, s.Store, chatID, e.Password, e.ProviderKey)...)); err != nil {
		return err
	}
	route := "/question/" + url.PathEscape(questionID) + "/reply"
	body := map[string]any{"answers": answers}
	if rt.endpoint.V2 {
		route = sessionPath(c.SessionID) + "/form/" + url.PathEscape(questionID) + "/reply"
		answer := map[string]any{}
		for i, group := range answers {
			key := "q" + strconv.Itoa(i)
			if question.Questions[i].Multiple {
				answer[key] = group
			} else {
				answer[key] = group[0]
			}
		}
		body = map[string]any{"answer": answer}
	}
	if err := rt.call(ctx, "POST", route, body, nil); err != nil {
		_ = s.transition(chatID, c.ActiveMessageID, storage.Waiting, "Question reply delivery is uncertain. Refresh the live questions before continuing.")
		return errors.New("question reply uncertain; refresh before continuing")
	}
	confirmation, _ := json.Marshal(map[string]string{"question_id": questionID})
	if err := s.Store.AppendActivity(ctx, chatID, rand.Text(), "question.reply.confirmed", redaction.JSON(confirmation, redaction.Values(ctx, s.Store, chatID, e.Password, e.ProviderKey)...)); err != nil {
		return &ControlError{Reason: "The question reply was delivered, but its confirmation could not be saved. Do not resend it. Refresh the chat before continuing."}
	}
	if s.questionActivity(chatID, c.ActiveMessageID, questionID, true) {
		return nil
	}
	s.turnMu.Lock()
	defer s.turnMu.Unlock()
	current, err := s.Store.Chat(ctx, chatID)
	if err != nil {
		return err
	}
	if current.ActiveMessageID != c.ActiveMessageID {
		return nil
	}
	reason := "The question reply was delivered, but ongoing execution is no longer monitored. Do not resend it. New messages and question replies remain blocked. Interrupt current work or stop the machine before continuing."
	if err := s.Store.Transition(ctx, chatID, c.ActiveMessageID, storage.Waiting, reason); err != nil {
		return err
	}
	// The confirmed answer may have resumed runtime work despite the lost
	// capture worker. Its previous question wait must no longer pause timeout.
	s.provisioner.BeginActivity(c.ContainerID)
	return &ControlError{Reason: reason}
}
