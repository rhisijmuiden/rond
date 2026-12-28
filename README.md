# Rond

Simple tickets, projects and ideas for teams of volunteers. *Meld het, wij maken het rond.*

[Nederlands](README.nl.md)

Rond is for teams that find a big service desk too much. No service levels, no escalations: someone reports something, someone picks it up, and everybody can see how it is going.

**Status:** reports and tickets are here, by mail too, a handbook with links, and projects (version 0.5). Software and ideas come next.

- Reporting takes a minute, on a phone too: a category, a question, a photo if you like
- The team sees what is open and who is on it, takes a ticket with one click and asks each other for help
- Mail when something happens, for everybody in their own language
- Rather mail than a form? A mail to your shared mailbox in Microsoft 365 becomes a ticket, and an answer ends up in it
- A handbook for the team: explanations, how-tos to tick off on a phone, and all the links you need
- Projects on a board and a timeline: what goes first, who does what, and everybody can vote and join in
- Everybody signs in with the Microsoft 365 account of the organisation
- Dutch and English, light and dark
- Mail goes out through your own mail server or through Microsoft 365
- One package on Debian 13 with everything in it, no separate database
- Backups to a NAS, FTP or SSH server, or OneDrive
- Updates with one click, with a production and a test channel

## Install

You need a Debian 13 machine or container and an app registration in Microsoft Entra ID. As root:

```sh
curl -fsSL https://raw.githubusercontent.com/rhisijmuiden/rond/main/packaging/install.sh -o install.sh
bash install.sh
```

[docs/install.md](docs/install.md) has all the steps, including the Microsoft part.

## Develop

Node 24 and pnpm.

```sh
pnpm install
ROND_DEFAULT_ADMIN=admin:choose-a-password pnpm dev   # web on :5173, API on :8080
pnpm typecheck && pnpm test
```

How it fits together: [docs/architecture.md](docs/architecture.md). What server and web agreed on: [docs/api-contract.md](docs/api-contract.md).
Changes go through a pull request to `test`, and from there to `main`.

## Licence

MIT, see [LICENSE](LICENSE). The names, logos and colours in `branding/` belong to their owners and are not included. Add your own folder to use Rond for your organisation, see [branding/README.md](branding/README.md).
