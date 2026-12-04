import { Bubble, BubbleContent } from "@flora/florets/components/bubble";
import { LoadingIndicator } from "@flora/florets/components/loading-indicator";
import { Message, MessageContent } from "@flora/florets/components/message";

import { Example, ExampleWrapper } from "../example";

export function Preview() {
  return (
    <ExampleWrapper>
      <Example title="Basic">
        <LoadingIndicator />
      </Example>
      <Example title="Text sizes">
        <div className="flex items-center gap-6 text-muted-foreground">
          <LoadingIndicator className="text-sm" />
          <LoadingIndicator />
          <LoadingIndicator className="text-2xl" />
        </div>
      </Example>
      <Example title="Still">
        <LoadingIndicator
          animated={false}
          aria-label="Needs you"
          className="text-muted-foreground"
        />
      </Example>
      <Example title="Chat">
        <div className="w-full space-y-6">
          <Message align="end">
            <MessageContent>
              <Bubble variant="muted">
                <BubbleContent>Can you fix the arrow keys in the view menu?</BubbleContent>
              </Bubble>
            </MessageContent>
          </Message>
          <Message>
            <MessageContent>
              <Bubble variant="ghost">
                <BubbleContent>I’ll check how the menu handles keyboard focus.</BubbleContent>
              </Bubble>
              <LoadingIndicator aria-label="Working" className="text-muted-foreground" />
            </MessageContent>
          </Message>
        </div>
      </Example>
    </ExampleWrapper>
  );
}
