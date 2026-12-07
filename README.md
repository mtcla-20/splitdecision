# SplitDecision

SplitDecision helps a group find a choice that balances overall satisfaction with fairness to the least-satisfied participant.

## Run locally

Requires Node.js 20.19+ or 22.12+.

```sh
npm install
npm run dev
```

Open the local URL Vite prints (normally `http://localhost:5173`). Run `npm test` for the automated tests and `npm run build` for a production build.

## Phase 1 architecture

- `src/App.tsx` contains routed home, create-decision, decision-room, preference, and results views.
- `src/lib/storage.ts` defines the `DecisionRepository` boundary and the temporary browser-local implementation. It also seeds the fictional dinner demonstration with five people and conflicting preferences. Replace this adapter with Supabase operations in Phase 2.
- `src/lib/algorithm.ts` is a pure deterministic recommendation function. Each ranking maps linearly from 100 to 0. Options vetoed by any participant are infeasible. Feasible options sort by `75% average + 25% minimum`, then minimum, average, and original option order.
- `src/types.ts` holds the shared domain types.

## Available in Phase 1

- Responsive homepage, example decision, and return links for locally saved decisions.
- Decision creation with category, description, deadline, editable options, and validation.
- Decision rooms with a shareable URL, display-name joining, private preference entry, move-up/down ranking controls, dealbreakers, and editable submissions.
- Results with feasibility, average/minimum satisfaction, group score, ranking bars, and an explanation grounded in the computed values.
- Local storage persists decisions on this browser profile. A room URL does not synchronize data across browsers or devices in Phase 1. Guest identity and preference access are not secure against other users of this browser profile; shared access control is Phase 2.

## Phase 2 and deployment

The app is not yet connected to Supabase and is not deployed. Before shared rooms, configure a Supabase project, database schema, Row Level Security policies, and client environment values. Keep privileged service-role credentials out of frontend code. Then implement the repository interface with Supabase and validate multi-device participation and authorization. For deployment, connect the Git repository to Vercel, configure the required environment values, and deploy the Vite project. These steps remain outstanding.
