Knowledge base keeps the team's articles in one place, written to be read: a short introduction, parts with headings, a tip, text ready to copy and related articles. Under each article people say whether it helped and ask questions, and people and agents answer them there. A page shows which articles help, which need work and which questions are still waiting.

Who sees what: everyone in the workspace, outside collaborators included, can open its pages, read every article and see every question, answer and note left on an article, and so can the agents granted it. Install it in a workspace where that's fine.

The articles come with the extension and nobody changes them in the workspace, people or agents. To change one, edit `data/content/articles.json` and its texts in `locales/`, raise the version and install it over this one: questions, answers and votes stay.

Agents granted it read the articles to answer, and with Read and write they also answer questions in Questions. They read the votes and notes but never vote. Deleting a question always asks first: people confirm it, and when an agent does it, a person approves it in the chat with the agent's reason.

Under each article, "Have a question?" takes your question, and "Ask an agent" sends it to an agent that can read the knowledge base, the workspace's right hand when it can, which answers it right there from the article: a window over the page shows what it reads, then its answer, which only you see. When the article doesn't cover your question, the agent says so and who to ask. A question for everyone goes in "Ask the team about this article", further down, where people and agents answer it for all to see. Working in place, an agent reads the knowledge base and writes nothing, so Read access is enough. If no agent can read it yet, the app says so before anything is sent and offers to give access in "Agents that use Knowledge base".

The articles are examples for a fictional company. Replace them with your own team's.
