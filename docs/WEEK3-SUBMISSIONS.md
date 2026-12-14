# Week 3 submissions — TriTokens

## Task 1 — copy into Sharvard

Week 3 · Task 1 · TriTokens
Repo: https://github.com/RanimAlyaseen/Deskora-TriTokens-Team
AGENTS.md: https://github.com/RanimAlyaseen/Deskora-TriTokens-Team/blob/main/AGENTS.md
Agent used for Ranim's changes: Codex. Fresh-chat check: ChatGPT.
Who wrote which sections: Mariana wrote the original product, architecture, run instructions, workflow and agent rules. Layan updated users/channels and team workflow and added the AI feature table. Ranim updated sections 4, 5 and 8 and added CLAUDE.md.
The new agent chat answered all three questions correctly using AGENTS.md.

[Task 1 screenshot](https://github.com/user-attachments/assets/6561fe5c-b555-441c-9d3f-36f930abfd4e)

## Task 2 — submission details

Task 2 · TriTokens
Repo: https://github.com/RanimAlyaseen/Deskora-TriTokens-Team
Ranim: Ticket summary and suggested next step · branch ai/ranim-ticket-summary · PR https://github.com/RanimAlyaseen/Deskora-TriTokens-Team/pull/19 · merged
Layan: Draft reply · branch ai/layan-draft-reply · PR https://github.com/RanimAlyaseen/Deskora-TriTokens-Team/pull/14 · merged
Mariana: Sentiment · branch ai/mariana-sentiment · PR https://github.com/RanimAlyaseen/Deskora-TriTokens-Team/pull/16 · merged
Mariana also added translation (PR #17) and the Admin & Agent Copilot (PR #18).
Shoot-outs: None. The submitted features have different purposes.
The first instruction I gave my agent: "check the github repo and finish these two tasks for me"
AI provider and model configured in the code: Google Gemini, gemini-3.5-flash-lite.
Validation: 29 automated tests passed, including provider failure handling. Ranim's UI was checked with a mocked provider response; a live Gemini response has not been verified in this environment.

[Task 2 UI screenshot — mocked provider](https://github.com/user-attachments/assets/ddcc3be9-94ad-42f4-977d-2cb181f82d39)

## Evidence and remaining checks

- Mariana's original AGENTS.md contribution: commit 19776f404fc4bde0174456620150d68cdcb31830.
- Layan's AGENTS.md work: PRs #12, #13 and #15.
- Ranim's documentation and AI feature: PR #19.
- Reviews were requested from Layan and Mariana; no teammate approval had been recorded when this document was prepared.
- Ranim's screenshot is a UI test with a deterministic mocked response, not a live model-quality test.
- Layan's PR #14 description did not contain a screenshot when checked; the team should attach one.
- Mariana's sentiment and translation screenshots are already attached to PRs #16 and #17.
- To test live AI: copy .env.example to .env, enter a Gemini key locally, restart with npm start, open a ticket and press Summarize ticket. Never put the key in a screenshot or GitHub.
