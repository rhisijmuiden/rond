# Rond

Eenvoudig meldingen, projecten en ideeën bijhouden, voor teams van vrijwilligers. *Meld het, wij maken het rond.*

[English](README.md)

Rond is voor teams die een grote servicedesk te veel vinden. Geen servicetijden en geen escalaties: iemand meldt iets, iemand pakt het op, en iedereen ziet hoe het ervoor staat.

**Stand van zaken:** melden en tickets zijn er, ook per mail, een handboek met links, en projecten (versie 0.5). Software en ideeën volgen.

- Melden kost een minuut, ook op je telefoon: een categorie, je vraag en als je wilt een foto
- Het team ziet wat er openstaat en wie ermee bezig is, pakt een ticket op met één klik en vraagt elkaar om hulp
- Mail als er iets gebeurt, voor iedereen in de eigen taal
- Liever mailen dan een formulier? Een mail naar je gedeelde mailbox in Microsoft 365 wordt een ticket, en een antwoord komt erin
- Een handboek voor het team: uitleg, how-to's om af te vinken op je telefoon, en alle links die je nodig hebt
- Projecten op een bord en een tijdlijn: wat voorgaat, wie wat doet, en iedereen kan stemmen en meepraten
- Iedereen logt in met het Microsoft 365-account van de organisatie
- Nederlands en Engels, licht en donker
- Mail gaat via je eigen mailserver of via Microsoft 365
- Eén pakket op Debian 13 waar alles in zit, geen losse database
- Back-ups naar een NAS, FTP- of SSH-server of OneDrive
- Bijwerken met één klik, met een productie- en een testkanaal

## Installeren

Je hebt een machine of container met Debian 13 nodig en een app-registratie in Microsoft Entra ID. Als root:

```sh
curl -fsSL https://raw.githubusercontent.com/rhisijmuiden/rond/main/packaging/install.sh -o install.sh
bash install.sh
```

Alle stappen, ook die bij Microsoft, staan in [docs/install.md](docs/install.md) (Engels).

## Meebouwen

Node 24 en pnpm.

```sh
pnpm install
ROND_DEFAULT_ADMIN=admin:kies-een-wachtwoord pnpm dev   # web op :5173, API op :8080
pnpm typecheck && pnpm test
```

Hoe het in elkaar zit: [docs/architecture.md](docs/architecture.md). Wat server en web hebben afgesproken: [docs/api-contract.md](docs/api-contract.md).
Wijzigingen gaan via een pull request naar `test`, en van daar naar `main`.

## Licentie

MIT, zie [LICENSE](LICENSE). De namen, logo's en kleuren in `branding/` zijn van hun eigenaren en vallen daar niet onder. Wil je Rond voor je eigen organisatie gebruiken, voeg dan een eigen map toe, zie [branding/README.md](branding/README.md).
