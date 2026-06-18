# TriasWeb Incidentdashboard

Interactief dashboard voor TriasWeb incidentexports in CSV-formaat.

De app draait lokaal of op een Node-hostingplatform. Gebruikers kunnen in de browser een CSV-bestand uploaden; de data wordt server-side ingelezen en gebruikt voor KPI's, grafieken, PRISMA-scores, root-cause analyse en AI-chat.

## Starten

```bash
npm start
```

Open daarna:

```text
http://127.0.0.1:4173
```

## Delen of deployen

Publiceer deze map als GitHub-repository. Zet nooit `.env` online; die staat in `.gitignore`.

Voor hosting heb je een Node.js host nodig, bijvoorbeeld Render, Railway, Fly.io, Azure App Service of een eigen server. Stel daar deze environment variables in:

```text
OPENAI_API_KEY=sk-proj-jouw-key
OPENAI_MODEL=gpt-5.4-mini
PORT=4173
```

Voor een publieke demo zonder OpenAI-key werkt de app ook met de lokale fallback-analyse.

Voor installatie op een Windows Server staat een aparte technische rider in:

```text
TECHNISCHE_RIDER_WINDOWS_SERVER.md
```

## OpenAI koppelen

Maak een bestand `.env` in deze map:

```bash
cp .env.example .env
```

Vul daarna je key in:

```text
OPENAI_API_KEY=sk-proj-jouw-key
OPENAI_MODEL=gpt-5.4-mini
```

Herstart vervolgens de server met `npm start`. De API-key blijft server-side en wordt niet naar de browser gestuurd.

## Wat zit erin

- Klikbare KPI's en grafieken voor type gebeurtenis, dienstmoment en ernst.
- CSV-upload vanuit de browser.
- AI-ondersteunde analyse per selectie met kernoorzaken, voorbeelden en oplossingsrichtingen.
- Chat met de onderliggende dataset vanuit de rol van kwaliteitsadviseur en data-analist.
- Anonieme tabelweergave: clientnamen en medewerkers worden niet getoond in het dashboard.

De AI-laag gebruikt OpenAI wanneer `OPENAI_API_KEY` in `.env` staat. Zonder key gebruikt het dashboard automatisch de lokale data-gedreven fallback.

## Andere CSV gebruiken

```bash
CSV_PATH="/pad/naar/export.csv" npm start
```
