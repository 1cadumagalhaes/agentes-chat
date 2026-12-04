# CRM

This workspace tracks its sales here: deals (companies it is selling to) and contacts (the people at them).

- A deal moves through its stages in order: lead, qualified, proposal, then won or lost. Move it when the conversation
  shows it moved, never ahead of it.
- Keep `nextStep` short and concrete ("Send the proposal by Friday"), and set `closeDate` when a date is agreed.
- `owner` is the id of the person responsible for the deal. Leave it as it is unless asked to change it.
- Before creating a deal, find it by its company: a deal for the same company may already exist.
- Values are in the workspace's currency, without symbols: 48000, not "$48k".
