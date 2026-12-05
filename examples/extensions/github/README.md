GitHub is a status board for the repositories your team works on: each one's latest workflow run on its default branch, its open pull requests with their checks, its recent workflow runs and its open issues. People add the repositories here. Agents you allow answer "is the build green on main?" or "which pull requests wait for review?", and can ask to re-run failed jobs, which a person approves first.

The token: the extension reads GitHub with one token that someone who manages credentials adds after installing, in Settings › Extensions, where GitHub's row shows Add key (later, the row's menu › Outside services). The token is kept in the workspace's Vault, sent only to api.github.com, and used only by the people and agents allowed to use it there. No browser or phone ever sees it, and the app shows only its last four characters. Saving it asks GitHub who it signs in as, and the row then says "Connected as" with that GitHub login.

To make the token, on GitHub open Settings › Developer settings › Personal access tokens › Fine-grained tokens › Generate new token, then:
- Resource owner: the user or organization that owns the repositories. An organization may first need to allow fine-grained tokens, or to approve this one.
- Repository access: Only select repositories, and pick the ones you'll add here. One is enough to start.
- Repository permissions, read-only: Metadata (Read, always on), Pull requests (Read), Issues (Read) and Actions (Read).
- To re-run failed jobs from the app, set Actions to Read and write instead. Without it everything else works, and the "Re-run failed jobs" button says what's missing.
- Expiration: pick one. Three days before it, the people who manage credentials get a notice. Once it expires, the screens say GitHub refused the key until someone replaces it.

Checks here are GitHub Actions workflow runs. GitHub doesn't let fine-grained tokens read the check runs that other services post on a commit, so those don't show.

Who sees what: everyone allowed to use the token in the Vault sees what it can read in the repositories added here, private ones included, and so do the agents you allow. Install it in a workspace where that's fine, and give the token access only to the repositories you want here.

GitHub's limits: GitHub allows a token 5,000 requests an hour, shared by everyone who uses this extension and by its agents. Nothing here refreshes on its own: pages read GitHub when they open and when you press Refresh.
- The home page makes 1 request plus 3 per repository, and shows at most 10 repositories: 31 requests at most.
- A repository's page makes 3, plus 1 per open pull request (at most 10) while Pull requests is open: 13 at most. Opening Issues adds 1.
- The home page shows how many requests are left this hour. If GitHub asks to wait, the screens say until when, and the app doesn't ask it again before then.

What it reads and sends: it reaches only api.github.com. It sends the owner and name of the repositories you add, branch names, commit ids, run numbers, the token, and a random id for each request. It doesn't tell GitHub who in the workspace is asking.

Good to know:
- A repository's default branch is read when it's added. If it changes on GitHub, stop watching the repository and add it again.
- A renamed repository stops working ("moved"): stop watching it and add it under its new name.
- Open issues come from GitHub's own count, which includes pull requests. The screens subtract the open pull requests when there are fewer than 20.
- The Issues tab shows the open issues among the 30 issues and pull requests updated most recently.
- Adding a repository that's already on the list says so instead of adding it twice.
