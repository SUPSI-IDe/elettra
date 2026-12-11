# Removing a transport company

## Status

This document records the agreed frontend behavior for the workspace-removal
follow-up. Step 1 updates documentation. The current interface supports adding
and selecting companies. The Remove action will arrive with steps 4 and 5.

## Rules and presentation

An ordinary account may remove any associated company when its personal
workspace is empty and has no pending elaboration. The first company selected
at registration follows the same rules. At least one company remains associated
with the account.

Use the Transport companies page and its List table for the action. Show Remove
alongside each company and explain blocking reasons in the same context.
Confirmation must name the company. Labels and messages follow the existing
English, Italian, French and German translations.

| Backend outcome | Frontend behavior |
| --- | --- |
| Last remaining company | Explain that at least one company is required |
| Personal resources present | Explain the resource categories that prevent removal |
| Work still pending | Explain that processing or cleanup must finish |
| Successful removal | Refresh the list, selector and verified account context |
| Company already absent | Refresh the directory and reconcile the selection |
| Network or temporary server failure | Show retry feedback and reconcile server state before claiming success |

The backend evaluates ownership and eligibility on submission. A disabled control
or an earlier eligibility response can become stale. A failed request must
preserve a usable selected workspace and the account's drafts.

## Selection and account reference

The server chooses a replacement from surviving workspaces. Use the saved
preferred workspace when it survives, otherwise the first survivor in the server's
company-name ordering with a workspace-ID tie-breaker.

If the removed company was active in this tab, refresh the verified account
identity and load the replacement with the existing full-document switch flow.
If the current company survives, retain the tab's selected workspace. Refresh
account context when the server changes its internal company reference.

A removed preference is replaced atomically by the backend. A surviving
preference retains its value. Company removal is an account operation and may
target an owned workspace other than the one selected in this tab.

## Other tabs and in-flight requests

Each tab retains its own workspace selection. A tab holding a removed workspace
must revalidate it on subsequent use and offer a surviving company. Cross-tab
notification may refresh the directory sooner. The server validates every
scoped request.

Cancel or disregard late responses from a removed workspace and clear its scoped
cache entries. Preserve the account/workspace identity of unsaved drafts and
surface recovery feedback for a stale tab. Saving into a replacement workspace
requires the user's explicit action.

Re-adding a removed company creates a fresh empty workspace. Its new ID keeps
old cache entries and drafts separate from the new working context.

The backend implementation must handle the account-reference, session and
credential-binding transition before the frontend removal action is enabled.
Global supervisors retain their dedicated supervision surface.

## Implementation and verification

| Step | Frontend contribution |
| --- | --- |
| 1 | Record these rules and link them from the README |
| 2 and 3 | Coordinate with the backend database and API work, including eligibility reasons and verified account refresh |
| 4 | Add Remove, named confirmation, translated blocking feedback, refreshed list and selector with focused tests |
| 5 | Handle active-company replacement, other tabs, stale responses and drafts with focused tests |
| 6 | Verify the compiled frontend against the migrated backend, update the user guide and affected README sections, run complete suites and update the local stack |

Cover an empty first company, an empty secondary company, the last company,
resource and pending-work conflicts, removed preferences, multiple tabs,
concurrent operations, failure/retry, account refresh and re-addition. Exercise
desktop and mobile layouts, keyboard use and all four languages.

Use focused tests during functional steps and complete suites at step 6.
Browser tests with a mocked backend provide a deterministic version response
and investigate other unexpected API/proxy failures. Local processes and child
processes use at most eight logical CPUs. Step 1 checks documentation and links.
