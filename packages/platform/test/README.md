# Platform tests

`pnpm --filter @rond/platform test` runs unit tests and the API tests. Set `ROND_LOG_LEVEL=info` in the script to see the server log.
`access.test.ts` reads every registered route from the server, so a new route is checked against each role by itself.

The backup tests run against real servers when these variables are set:

| Variable | Example |
|---|---|
| `ROND_IT_FTP_HOST`, `ROND_IT_FTP_PORT`, `ROND_IT_FTP_USER`, `ROND_IT_FTP_PASS` | an FTP server that also supports explicit FTPS (AUTH TLS) |
| `ROND_IT_SMB_HOST`, `ROND_IT_SMB_PORT` (optional), `ROND_IT_SMB_SHARE`, `ROND_IT_SMB_USER`, `ROND_IT_SMB_PASS` | an SMB server (Samba, Windows, NAS); needs `smbclient` installed |
| `ROND_IT_SCP_HOST`, `ROND_IT_SCP_PORT`, `ROND_IT_SCP_USER`, `ROND_IT_SCP_KEY` | an SSH server; `ROND_IT_SCP_KEY` is a path to a private key |

Three always run without a real server: OneDrive, against the Microsoft login + Graph mock in `test/graph-mock.ts`, and FTP and SCP, against the small servers in `test/ftp.test.ts` and `test/scp.test.ts`.
