# Technische Rider - Installatie op Windows Server

Deze rider beschrijft hoe het TriasWeb Incidentdashboard op een Windows Server kan worden geïnstalleerd en beheerd.

## 1. Doel van de applicatie

Het dashboard is een Node.js-webapplicatie waarmee gebruikers een CSV-export met incidentmeldingen kunnen uploaden en analyseren. De applicatie toont KPI's, grafieken, onderliggende meldingen, AI-analyse, kernoorzaken, oplossingsrichtingen en een AI-datachat.

De OpenAI API-key blijft server-side en wordt niet naar de browser gestuurd.

## 2. Technische eigenschappen

- Runtime: Node.js
- Startbestand: `server.js`
- Frontend: statische HTML/CSS/JavaScript in `public/`
- Package manager: npm
- Externe npm-packages: geen
- Configuratie: `.env`
- Standaardpoort lokaal: `4174` in de huidige ontwikkelopstelling
- Productiepoort: naar keuze, vaak achter IIS op `80/443`

## 3. Benodigdheden op Windows Server

Installeer:

- Windows Server 2019 of nieuwer
- Node.js LTS
- Git, optioneel maar aanbevolen
- NSSM of PM2 om de app als Windows Service te draaien
- IIS met reverse proxy, optioneel maar aanbevolen voor HTTPS en nette URL's

Controleer na installatie:

```powershell
node -v
npm -v
```

## 4. Project plaatsen

Plaats de projectmap bijvoorbeeld hier:

```text
C:\apps\triasweb-incident-dashboard
```

De map moet minimaal bevatten:

```text
server.js
package.json
README.md
public\
  index.html
  app.js
  styles.css
  logo.svg
```

## 5. Environment configureren

Maak in de projectmap een bestand `.env`.

Voorbeeld:

```env
PORT=4174
OPENAI_API_KEY=sk-proj-vul-hier-de-key-in
OPENAI_MODEL=gpt-5.4-mini
```

Belangrijk:

- Zet `.env` nooit in Git.
- Beperk leesrechten op `.env` tot beheerders en het service-account.
- Vervang de API-key bij vermoeden van ongewenste toegang.

## 6. Luisteradres controleren

In de huidige ontwikkelversie luistert de server op `127.0.0.1`. Dat betekent dat de app alleen lokaal bereikbaar is op de server.

Voor productie zijn er twee opties:

### Optie A - Aanbevolen: IIS reverse proxy

Laat Node.js luisteren op `127.0.0.1:4174` en zet IIS ervoor. Gebruikers benaderen dan IIS via HTTPS, bijvoorbeeld:

```text
https://incidentdashboard.organisatie.nl
```

IIS stuurt intern door naar:

```text
http://127.0.0.1:4174
```

Voordeel:

- Node.js is niet direct publiek bereikbaar.
- HTTPS en certificaten lopen via IIS.
- Beheer past beter bij Windows Server.

### Optie B - Direct bereikbaar maken

Pas `server.js` aan zodat de server luistert op `0.0.0.0` in plaats van `127.0.0.1`.

Alleen doen als firewall, netwerksegmentatie en HTTPS goed geregeld zijn.

## 7. Handmatig starten voor test

Open PowerShell als beheerder:

```powershell
cd C:\apps\triasweb-incident-dashboard
npm start
```

Open op de server:

```text
http://127.0.0.1:4174
```

Als de app start, verschijnt ongeveer:

```text
TriasWeb incident dashboard: http://127.0.0.1:4174
CSV: nog niet geladen
```

## 8. Als Windows Service draaien met NSSM

Installeer NSSM en plaats bijvoorbeeld:

```text
C:\tools\nssm\nssm.exe
```

Maak de service:

```powershell
C:\tools\nssm\nssm.exe install TriasWebIncidentDashboard
```

Vul in het NSSM-venster:

```text
Path:      C:\Program Files\nodejs\node.exe
Startup:   C:\apps\triasweb-incident-dashboard
Arguments: server.js
```

Stel bij `I/O` logbestanden in:

```text
Output: C:\apps\triasweb-incident-dashboard\logs\stdout.log
Error:  C:\apps\triasweb-incident-dashboard\logs\stderr.log
```

Maak de logmap vooraf:

```powershell
mkdir C:\apps\triasweb-incident-dashboard\logs
```

Start de service:

```powershell
nssm start TriasWebIncidentDashboard
```

Status controleren:

```powershell
nssm status TriasWebIncidentDashboard
```

Herstarten na wijziging:

```powershell
nssm restart TriasWebIncidentDashboard
```

## 9. Firewall

Als IIS reverse proxy wordt gebruikt:

- Extern open: `443`
- Optioneel extern open: `80` voor redirect naar HTTPS
- Intern Node.js: `4174`, bij voorkeur alleen lokaal

Als Node.js direct bereikbaar moet zijn:

```powershell
New-NetFirewallRule `
  -DisplayName "TriasWeb Incidentdashboard 4174" `
  -Direction Inbound `
  -Protocol TCP `
  -LocalPort 4174 `
  -Action Allow
```

## 10. IIS reverse proxy, hoofdlijnen

Installeer in IIS:

- URL Rewrite
- Application Request Routing, ARR

Zet in ARR proxy aan:

```text
IIS Manager > Server > Application Request Routing Cache > Server Proxy Settings > Enable proxy
```

Maak een website of applicatie aan voor de gewenste hostnaam.

Maak een rewrite rule:

```text
Pattern:       (.*)
Rewrite URL:   http://127.0.0.1:4174/{R:1}
```

Koppel daarna een TLS-certificaat aan de IIS-site.

## 11. Privacy en beveiliging

De app bevat maatregelen om namen te anonimiseren:

- Tekst naar AI wordt server-side geanonimiseerd.
- Chatantwoorden worden server-side opnieuw geanonimiseerd.
- Incidentdetails in de popup worden server-side geanonimiseerd.

Aanvullende beheerafspraken:

- Log geen CSV-inhoud in serverlogs.
- Zet `.env` niet in versiebeheer.
- Beperk toegang tot de servermap.
- Gebruik HTTPS voor gebruikers.
- Bewaar geüploade CSV-bestanden niet op schijf, tenzij dit bewust wordt toegevoegd en juridisch is afgestemd.
- Controleer periodiek of de OpenAI API-key nog nodig en geldig is.

## 12. Updates uitrollen

Stappen:

```powershell
cd C:\apps\triasweb-incident-dashboard
```

Plaats de nieuwe bestanden of haal ze op via Git:

```powershell
git pull
```

Herstart daarna de service:

```powershell
nssm restart TriasWebIncidentDashboard
```

Controleer:

```text
http://127.0.0.1:4174
```

Of via de publieke IIS-URL.

## 13. Troubleshooting

### Poort al in gebruik

```powershell
netstat -ano | findstr :4174
```

Zoek het proces:

```powershell
tasklist /FI "PID eq <PID>"
```

### App start niet

Controleer:

- Staat `.env` in de juiste map?
- Is `OPENAI_API_KEY` gevuld?
- Is Node.js beschikbaar?
- Staat `server.js` in de projectroot?
- Heeft het service-account rechten op de projectmap?

Bekijk logs:

```text
C:\apps\triasweb-incident-dashboard\logs\stdout.log
C:\apps\triasweb-incident-dashboard\logs\stderr.log
```

### AI geeft geen antwoord

Controleer:

- Is de OpenAI API-key geldig?
- Heeft de server internettoegang naar de OpenAI API?
- Blokkeert de firewall uitgaand HTTPS-verkeer?
- Staat `OPENAI_MODEL=gpt-5.4-mini` of een ander toegestaan model correct ingesteld?

## 14. Acceptatiecheck na installatie

Controleer met een testgebruiker:

- De URL opent via HTTPS.
- Een CSV kan worden geladen.
- Het dashboard start leeg en vult pas na upload.
- Grafieken zijn klikbaar.
- AI-analyse verschijnt na upload/selectie.
- AI-datachat gebruikt de actieve selectie.
- Namen van cliënten of medewerkers verschijnen niet in chat of incidentpopup.
- Service herstart automatisch na server reboot.

