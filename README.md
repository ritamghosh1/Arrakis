# Arrakis — A Discovery Platform for Developers 

**Build something. Show it. Let people try it.**

[Live Demo](https://arrakis-web.vercel.app) · [Repository](https://github.com/ritamghosh1/Arrakis)


## Developers are creators too

Artists create paintings. Writers create stories. Developers create apps, tools, and experiences.

Arrakis supports the creative work of developers by helping them showcase what they build, reach people who might use it, and collect feedback to improve it. It brings project discovery, hassle-free demos, community feedback, and hackathon showcases into one place.

## The problem

Many indie, student, and hackathon projects stop at a repository link. Their developers struggle to find early users and useful feedback.

People who might benefit from these projects often cannot tell what they do or how to try them without reading code or setting up a development environment.

Hackathon organizers face a related challenge: keeping submissions together and helping participants’ work remain discoverable after the event ends.

## Our solution

Arrakis is a short-form, utility-first social feed for projects.

Developers share a demo reel, explain the problem their project solves, and attach a demo target. Visitors discover projects, open their demos, and share structured feedback.

The goal is simple: **make the path from creating something to getting it into people’s hands easier.**

## Current features

### Project discovery and recommendations

- A vertical project feed with short demo videos and clear problem descriptions.
- Personalized recommendations using interests, activity, and follow relationships, with explanations for recommendations.
- An 80/20 recommendation mix designed to give new builders visibility alongside established projects.
- An Explore page with problem-based search and filters for category, demo type, and verification status.
- Follow, upvote, save, and share controls.
- Project pages and developer profiles.

### Try projects and leave feedback

Arrakis helps visitors move from watching a project to exploring it.

- A **Try Live Demo** panel for opening supported project demos.
- An in-app browser for compatible web demos, with an external-opening option when needed.
- Form-based trial interfaces and streamed terminal output for the API/container demo flow.
- Quick feedback: whether the project worked, whether the visitor would use it again, and an optional note or feature idea.

Demo behavior depends on the project’s target and configured services. The included sandbox service currently replays mock trial events; real Docker execution and production sandbox hardening remain implementation work. Some seeded listings also use placeholder URLs.

### Existing points, rewards, and standings

**Community points already exist in Arrakis.**

Viewers can become active testers and reviewers, earning **Scout XP** for eligible trials and reviews. Levels, badges, and tester standings recognize their participation.

Developers also have builder scores and project rankings. Proof-of-Trial scoring gives more weight to feedback backed by hands-on testing than to passive votes. Scoring logic includes protections against self-events and repeated votes.

This creates a useful exchange:

- Developers get visibility and feedback on their creations.
- Reviewers earn recognition for testing projects and helping builders improve.
- Visitors get signals about projects people have actually explored.

### Hackathon spaces and submissions

Arrakis lets hackathon organizers create a space for their event and share a submission link with participants.

Participants can publish projects **under that hackathon’s name**, keeping submissions connected to the event where they were created.

- **For organizers:** a shared showcase for their hackathon’s submissions.
- **For participants:** select a hackathon while publishing or use its submission link.
- **For visitors:** browse project listings by hackathon and explore what participants built.
- **In the feed:** associated projects display **“Built at [Hackathon Name]”**, preserving their event connection during discovery.

This helps hackathon projects remain visible beyond submission day.

### Publishing and developer profiles

Developers can publish a project with:

- A title and a clear explanation of the problem it solves.
- A demo video.
- A category and tags.
- A demo target.
- An optional hackathon association.

Supported demo configurations include web links, API targets, containers, and desktop handoff.

Profiles bring together a developer’s projects, reviews, and community standing. Sharing and direct project links help builders invite others to try their work.

### Steps to discourage plagiarism

Arrakis takes basic steps to discourage duplicate or lightly modified project submissions.

Content fingerprints and similarity checks on project listings help reduce repeated content and support a fairer discovery experience.

These are listing-level checks, rather than a guarantee of originality or a source-code plagiarism audit.

## How Arrakis works

### For developers

Build a project → prepare a demo → explain what it solves → attach a demo target → optionally associate a hackathon → publish → collect feedback.

### For viewers and reviewers

Discover a project → open its demo → try it → leave feedback → earn eligible XP and build community standing.

### For hackathon organizers

Create an event space → share its submission link → collect projects under the event name → let visitors browse and try the submissions.

## Future scope: AI-generated project reels

**Sharing a project should not require developers to become video editors.**

We plan to let developers provide:

- A text description of their project.
- A demo link or images.

Arrakis’s AI will turn those inputs into a short, video-reel-style showcase, ready for uploading.

This will help developers explain their work and prepare a showcase with less time spent recording and editing.

**AI reel generation is planned.** The current publishing flow accepts developer-provided demo videos. Existing AI indexing and recommendation work is separate from this future feature.

## Architecture and technology

```text
Next.js web app
  └─ API routes
      ├─ Publishing, hackathons, profiles, and feedback
      ├─ Recommendations and search / FastAPI service
      ├─ Trial interfaces / mock sandbox service
      ├─ Scoring and leaderboards
      └─ PostgreSQL + pgvector
          Redis for service infrastructure
```

| Layer | Technology |
|---|---|
| Web application | Next.js 15, React, TypeScript, Tailwind CSS |
| Shared contracts | TypeScript types, OpenAPI, Drizzle schema |
| Recommendations | Python FastAPI, interest vectors, follow graph, text/vector search |
| Data and infrastructure | PostgreSQL 16 with pgvector, Redis 7, Docker Compose |
| Scoring | TypeScript scoring service, Proof-of-Trial, Scout XP |
| Trial service | TypeScript HTTP service with mock SSE trial streams |
| AI indexing | Transcription, problem extraction, and embeddings, with fallback paths |

The repository supports seeded/mock operation for development. Available integrations depend on environment configuration; this architecture does not imply every external service is active in the hosted demo.

## Repository structure

```text
Arrakis/
├─ apps/web/              # Feed, Explore, publishing, hackathons, profiles
├─ services/recommender/  # Recommendations, search, and AI indexing
├─ services/sandbox/      # Trial API and mock event streams
├─ services/scoring/      # Scoring, XP, and leaderboards
├─ packages/contracts/   # Shared types, schema, seeds, deduplication
├─ infra/                # PostgreSQL/Redis setup and migrations
├─ scripts/
├─ AGENTS.md
├─ DESIGN.md
├─ PLANS.md
├─ TODOS.md
└─ transcript.md
```

## Local setup

### Run with seed data

Use a current Node.js LTS release and npm. Docker and an OpenAI API key are not required for the basic mock flow.

```bash
git clone https://github.com/ritamghosh1/Arrakis.git
cd Arrakis
npm install
cp .env.example apps/web/.env.local
npm run dev:web
```

Keep `MOCK=1` and `USE_DB=0` for seeded development.

Open **http://localhost:3000**.

### Optional database-backed development

```bash
docker compose -f infra/docker-compose.yml up -d postgres redis
npm run seed:db
```

Configure `DATABASE_URL` in the environment used by the seed command. Then set `USE_DB=1` and the matching database URL in `apps/web/.env.local`, and restart the web app.

Other services and AI integrations require their corresponding setup and environment variables. See [.env.example](./.env.example).

### Project checks

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
```

## Project documentation

- [AGENTS.md](./AGENTS.md) — repository working agreement.
- [PLANS.md](./PLANS.md) — architecture and implementation plans.
- [TODOS.md](./TODOS.md) — implementation checklist; verify against current code when assessing feature status.
- [DESIGN.md](./DESIGN.md) — visual design guidance.
- [transcript.md](./transcript.md) — original pitch transcript and product background.

---

**You create it. Arrakis helps people discover it.**
