# Lance do Pix

Aplicação web de disputas por prêmios com usuários, lances, saldos e atividade persistidos no PostgreSQL. Apenas a confirmação de pagamento de recargas é simulada até a integração Pix; o acesso Google usa uma conta de teste enquanto o provedor não está integrado.

## Run & Operate

- Start the `artifacts/lance-admin: web` workflow to open the admin preview at `/admin/`.
- Start the `artifacts/lance-do-pix: web` workflow to run the client at `/`.
- Start the `artifacts/api-server: API Server` workflow to run the API at `/api`.
- The API requires `DATABASE_URL` and `SESSION_SECRET` in Replit Secrets.
- Admin access uses `ADMIN_ACCESS_KEY_HASH` in Replit Secrets: a 64-character SHA-256 hex digest of the random private key. Never store the raw key in the app or share it in chat.
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/lance-do-pix/index.html` — interface web
- `artifacts/lance-admin` — painel administrativo isolado do client consumidor
- `artifacts/api-server/src` — autenticação, estado compartilhado e regras das disputas
- `artifacts/api-server/src/routes/admin` — endpoints administrativos em `/api/admin`
- `lib/db/src/schema` — esquema PostgreSQL
- `lib/api-spec/openapi.yaml` — contrato da API

## Architecture decisions

- Usuários e atividade compartilhada são persistidos no PostgreSQL; a interface não inventa lances ou saldos.
- Recargas consultam pacotes ativos no banco. A compra envia apenas o ID do pacote; preço e bônus são gravados como snapshot, e o bônus aumenta créditos sem contar como dinheiro recebido.
- O client consumidor e o painel administrativo permanecem separados; endpoints de administração ficam no namespace `/api/admin`.
- O bot oficial, quando habilitado, deve aparecer identificado no site e só pode usar caixa realmente recebida dentro dos limites operacionais configurados.
- Recargas exibem uma confirmação explicitamente simulada até a integração Pix.

## Product

Usuários criam contas, consultam disputas compartilhadas, participam com lances debitados da carteira e podem solicitar resgate de prêmios. Recargas usam uma simulação claramente identificada até a integração Pix. Não usar saldos iniciais, lances, usuários ou disputas artificiais.
- Em “Meus leilões”, a linha secundária mostra apenas quando cada disputa encerrou (por exemplo, “Há 10 min” ou “Ontem às 12:50”), sem número da disputa nem quantidade de lances; resultados perdidos usam o status “Lance superado”. A opção “Meus leilões” no modal de conta não exibe a quantidade de resgates disponíveis.

## User preferences

- Não usar dados ou atividade de demonstração. A única simulação permitida é o status do pagamento de recargas; Google pode usar uma conta de teste até haver integração.
- Reutilizar em toda a interface os padrões e tokens visuais globais do app; não criar estilos ou paletas próprias para cada componente.

## Gotchas

- Não executar `push-force` nem alterar o banco de produção sem confirmar o banco-alvo e revisar o impacto.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
