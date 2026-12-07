# Errors

The main rule should be: **placement communicates scope.**

| Situation | Where it belongs | Proposed treatment |
| --- | --- | --- |
| An action failed, such as logging out | The existing toast area | Couldn’t log out · Retry · dismiss |
| Background updates stopped across Flora | A dedicated strip in the app shell, outside page content | Live updates unavailable · Reconnecting… |
| Some PR data is unavailable | Inside the PR results area | A persistent, clearly titled notice naming the affected chats |
| The whole view cannot load | In place of the results | Couldn’t load pull requests with a working recovery action |
| A form value is invalid | Beside that field | Specific validation guidance |
