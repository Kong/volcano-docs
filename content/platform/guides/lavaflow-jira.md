---
title: 'Run LavaFlow from a Jira ticket'
description: 'Mention LavaFlow on a Jira Cloud ticket and follow the run in your private agent conversation.'
---

Comment with `@LavaFlow` on a ticket in a connected Jira project. [LavaFlow](lavaflow.md) uses the ticket to investigate the problem and follows the connected Volcano project's LavaFlow settings for diagnosis, pull requests, and merge. You can follow the run and open the Volcano run or GitHub pull request from your private Jira agent conversation.

For a specific change, describe it in your own comment:

```text
@LavaFlow Add an empty-state message when a customer has no saved searches.
```

LavaFlow uses the ticket's summary, description, and the triggering comment. The triggering comment can request a code change. The ticket description supplies context for the investigation. Other comments, attachments, and linked pages stay in Jira.

## Connect Jira

Jira Cloud must have Rovo enabled. The Volcano project's capabilities must include `lavaflow.jira`.

1. A Jira administrator installs the Volcano LavaFlow app on the Jira Cloud site using the installation link provided by Volcano.
2. In Volcano **Account Settings**, choose **Connect Jira** while signed in to the account that owns the Volcano project. Keep that browser session open.
3. Open **LavaFlow** in your Jira personal settings. Paste your own pairing code and select **Verify**. In Volcano, select **Check verification**, confirm the site and Jira identity, then choose **Confirm connection**.
4. In the Volcano project's LavaFlow **Integrations**, choose the Jira site and select **Get Jira approval code**. A Jira administrator enters that code and the Jira project key in their Jira LavaFlow settings.
5. In Volcano, select **Check verification**, check the approved Jira project, and choose **Bind Jira project**. Each Jira project has one Volcano target. LavaFlow uses that target's configured repository.

Each person who will invoke LavaFlow links their own Jira identity. To remove access, choose **Disconnect** in Volcano Account Settings. To stop an entire Jira project from starting runs, choose **Unbind** in the Volcano project's integrations or uninstall LavaFlow in Jira. Those changes also stop outstanding work when LavaFlow next checks access. Any GitHub actions already completed remain in place.

## Follow a run

The Jira agent conversation is private to the requester. Jira keeps its existing ticket assignee, status, and comments. To see the latest progress on a run that outlasts the Jira conversation, open the run in Volcano.

The Volcano project's stage governs what happens next. With **Diagnose**, LavaFlow investigates and links to findings in Volcano. With **Pull Request**, it can open a PR for review. With **Merge**, a fix can merge after it meets the project's LavaFlow policy and GitHub's checks and approvals. You can request a narrower outcome in your comment, such as keeping a PR in draft.
