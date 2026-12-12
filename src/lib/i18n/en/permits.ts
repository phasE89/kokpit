/** English texts of Claude Code's permission prompts answered from Kokpit (Permits.tsx, lib/permits.ts, data/permits.ts). Key = the Czech text exactly as in the code. */
export const PERMITS: Record<string, string> = {
  // API (POST /api/v1/permits and friends)
  "Pošli {nonce, tool, kind, summary}.": "Send {nonce, tool, kind, summary}.",
  "nonce: 22–64 znaků A–Z, a–z, 0–9, _ a -.": "nonce: 22–64 characters A–Z, a–z, 0–9, _ and -.",
  "tool: název nástroje, 1–80 znaků.": "tool: the tool's name, 1–80 characters.",
  "kind: command, edit nebo other.": "kind: command, edit or other.",
  "summary: 1–8000 znaků.": "summary: 1–8000 characters.",
  "summary nesmí obsahovat řídicí, směrové ani neviditelné znaky.": "summary must not contain control, bidi or invisible characters.",
  "Taková žádost o povolení tu není.": "No such permission request here.",
  "Povolování příkazů z Kokpitu je vypnuté (Nastavení). Zeptej se v terminálu.": "Allowing commands from Kokpit is off (Settings). Ask in the terminal.",
  "V projektu čeká už {n} žádostí o povolení — počkej na odpověď.": "{n} permission requests already wait in this project — wait for an answer.",
  "Povoleno z Kokpitu: {tool}": "Allowed from Kokpit: {tool}",
  "Zamítnuto z Kokpitu: {tool}": "Denied from Kokpit: {tool}",
  "{project}: {agent} čeká na povolení": "{project}: {agent} is waiting for permission",
  "Odpověď je jen allow nebo deny.": "The answer is allow or deny.",

  // The cards (Přehled, Teď, Zprávy)
  "{Agent} čeká na povolení": "{Agent} is waiting for permission",
  "Agenti čekají na povolení": "The agents are waiting for permission",
  "čeká < 1 min": "waiting < 1 min",
  "čeká {n} min": "waiting {n} min",
  "čeká {h} h {m} min": "waiting {h} h {m} min",
  "Nástroj": "Tool",
  "Co {agent} spustí": "What {agent} will run",
  "Zamítnout": "Deny",
  "Povolit jednou": "Allow once",
  "Povoleno — předáno do terminálu": "Allowed — handed to the terminal",
  "Zamítnuto": "Denied",
  "{Agent} už na odpověď nečeká.": "{Agent} is no longer waiting for an answer.",

  // Nastavení, connecting a project
  "Povolení příkazů": "Allowing commands",
  "Povolovat příkazy z Kokpitu": "Allow commands from Kokpit",
  "Když se agent v terminálu zeptá, jestli smí něco spustit, otázka přijde i sem a odpovíš klepnutím. Kdo zná heslo do Kokpitu, může na tvém počítači povolit příkaz, o který agent požádá.": "When your agent asks in the terminal whether it may run something, the question comes here too and you answer with a tap. Whoever knows the Kokpit password can allow a command the agent asks for on your computer.",
  "Povolovat příkazy tohoto projektu z Kokpitu": "Allow this project's commands from Kokpit",
  "Když se agent v terminálu zeptá, jestli smí něco spustit, přijde otázka i do Kokpitu. Kdo zná heslo do Kokpitu, může na tvém počítači povolit příkaz, o který agent požádá.": "When your agent asks in the terminal whether it may run something, the question comes to Kokpit too. Whoever knows the Kokpit password can allow a command the agent asks for on your computer.",
  "odpověď na žádost o povolení": "answer to a permission request",
  "povolování příkazů z Kokpitu": "allowing commands from Kokpit",
};
