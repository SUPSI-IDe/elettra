# Removing a transport company

## Status

This document records the agreed frontend behavior for the workspace-removal
feature. The interface includes named confirmation, eligibility feedback,
refreshed company lists and safe recovery for tabs using a removed workspace.
The combined local-stack rehearsal and complete suites are recorded below.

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

## Step 4 interface

The page requests GET /api/v1/workspaces/removal once for batch eligibility.
Remove stays disabled during checking, when the backend reports a blocker, and
when eligibility is unavailable. For saved data, an information button beside
Remove explains how to empty the company's workspace. It opens on hover, focus
or tap. Other reasons appear below the row. All reasons are part of the Remove
button's accessible description. Check again
reconciles the directory and eligibility after a failure.

Confirmation uses the existing native confirmation pattern and names the
company. Add and Remove share a mutation lock. DELETE submits an authenticated
account operation. The API client validates the remaining directory, replacement
and account reference before applying the response.

When the active company and account reference both survive, the list updates
in place. A change to either triggers a full-document reload with the validated
surviving selection so startup refreshes the account identity. Public agency choices are refreshed
after removal while preserving a valid add-company selection.

After a failed or lost DELETE response, reconcile the directory before retrying.
If the company is already absent, show the verified directory state. Ignore
directory responses that started before a subsequent mutation. Late eligibility
requests are aborted when a newer check starts or the page is destroyed.

The controls and reasons are translated into the four UI languages. The list
retains the width of the add-company field and wraps long names and blocking
text on narrow screens.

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

## Step 5: open tabs and recovery

Successful removal publishes an account-scoped local-storage invalidation hint.
Other tabs fetch /auth/me and the workspace directory afresh; notification data
never supplies identity or authorization. Focus, becoming visible and a scoped
404 with the exact Workspace not found response also trigger verification.
Ordinary missing-resource responses retain their normal behavior.

If the selected workspace survives, retain the form and selection, update the
verified account reference and refresh the selector. If it has disappeared, abort
its requests, erase its scoped session caches and make the old view inert. Show
a translated warning with an explicit Continue with company action. Unsaved
form values remain visible in their original tab until the user continues;
continuing reloads a fresh document and discards those values. No draft is saved
or transferred into another company's workspace.

Startup may replace an absent saved selection with the server's verified
preference because that new document contains no live editor. Scoped history
and new-tab route data still cannot carry detail IDs across workspaces. Re-adding
a company receives a new workspace ID and does not restore the retired caches.
Transient revalidation errors leave the current draft and selection unchanged;
the server continues to check every scoped request.

Removal invalidation hints use a timestamp, so they also work on HTTP staging
where secure-context UUID APIs are unavailable. The hint has no authorization
role: receiving tabs still fetch and validate their own directory and identity.
