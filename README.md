# darshanPay — Distributed Payment Processing System

A distributed payment processing platform built with **Java 17** and **Spring Boot 4.0.6** microservices, paired with a React + Vite frontend (**darshanPay**). The system implements wallet management, payment processing, Redis-backed idempotency and distributed locking, Kafka event-driven email notifications, and stateless HS256 JWT authentication.

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Repositories & Services](#repositories--services)
- [Tech Stack](#tech-stack)
- [Core Engineering Concepts](#core-engineering-concepts)
- [API Reference (Actual Implementation)](#api-reference-actual-implementation)
- [Quick Start](#quick-start)
- [Known Limitations & Roadmap](#known-limitations--roadmap)
- [Design Decisions](#design-decisions)

---

## Overview

darshanPay models a microservices-based payment platform where:
- **Account Service** owns wallet accounts, balances, deposits, withdrawals, and JWT issuance.
- **Transaction Service** orchestrates payments between wallets using Redis idempotency caching, Redis distributed locking, PostgreSQL persistence, and Kafka event publishing.
- **Notification Service** consumes `payment-events` asynchronously from Kafka and dispatches plain-text confirmation emails to both sender and receiver via MailHog SMTP.
- **Frontend (darshanPay Web App)** provides a responsive dashboard, auth flow, wallet controls, idempotent send-money workflow, transaction receipt view, and dark/light theme.

---

## Architecture

### High-Level Design

![High Level Design](docs/HLD-payment-processing-system.png)

> **Note:** The conceptual HLD image shows an API Gateway as a planned component. **No API Gateway service exists yet** — clients currently communicate directly with `account-service` (`:8081`) and `transaction-service` (`:8082`).

```mermaid
flowchart LR
    Client["Client / darshanPay Frontend\n(Vite Proxy in Dev)"]

    subgraph Services["Spring Boot 4.0.6 Microservices (Java 17)"]
        AS["Account Service\n:8081\n/auth/**, /api/accounts/**"]
        TS["Transaction Service\n:8082\n/api/transactions/**"]
        NS["Notification Service\n:8083\n(No REST endpoints)"]
    end

    subgraph Infra["Docker Compose Infrastructure"]
        PGA[("PostgreSQL 15\npostgres-account :5434")]
        PGT[("PostgreSQL 15\npostgres-transaction :5435")]
        Redis[("Redis 7\n:6379")]
        Kafka[["Apache Kafka 4.1.0\nKRaft Mode :9092\nTopic: payment-events"]]
        MailHog["MailHog\nSMTP :1025 | UI :8025"]
    end

    Client -->|"REST + Bearer JWT"| AS
    Client -->|"REST + Bearer JWT"| TS
    AS -->|"Spring Data JPA"| PGA
    TS -->|"Spring Data JPA"| PGT
    TS -->|"SET NX Lock + Idempotency"| Redis
    TS -->|"RestTemplate (sync)"| AS
    TS -->|"KafkaTemplate"| Kafka
    Kafka -->|"@KafkaListener\ngroup: notification-group"| NS
    NS -->|"JavaMailSender"| MailHog
```

**Key architectural properties:**
- **Database per service:** `account_db` (`:5434`) and `transaction_db` (`:5435`) are completely isolated.
- **Sync + Async communication:** Synchronous REST (`RestTemplate`) between Transaction Service and Account Service; asynchronous Kafka events (`payment-events`) to Notification Service.
- **Shared Redis layer:** Used by Transaction Service for idempotency lookups (24h TTL) and per-sender distributed locks (30s TTL).

---

## Repositories & Services

| Component | Repository | Port | Responsibility |
|---|---|---|---|
| System Infra & Docs | `payment-processing-system` (this repo) | — | Docker Compose, architecture diagrams, setup guide |
| Account Service | [payment-processing-account-service](https://github.com/darshanPC25/payment-processing-account-service) | `8081` | Accounts, wallet deposit/withdraw, JWT auth |
| Transaction Service | [payment-processing-transaction-service](https://github.com/darshanPC25/payment-processing-transaction-service) | `8082` | Payment processing, idempotency, locking, Kafka producer |
| Notification Service | [payment-processing-notification-service](https://github.com/darshanPC25/payment-processing-notification-service) | `8083` | Kafka consumer, sender/receiver email notifications |
| Frontend (darshanPay Web) | [payment-processing-frontend](https://github.com/darshanPC25/payment-processing-frontend) | `5173` (dev) | React 19 + Vite UI for auth, wallet, transfers, and receipts |

### Account Service LLD
![Account Service LLD](docs/LLD-account-service.png)

### Transaction Service LLD
![Transaction Service LLD](docs/LLD-transection-service.png)

### Notification Service LLD
![Notification Service LLD](docs/LLD-notification-service.png)

---

## Tech Stack

| Layer | Technology |
|---|---|
| Language | Java 17 |
| Framework | Spring Boot `4.0.6` |
| Databases | PostgreSQL 15 (`account_db`, `transaction_db`) |
| Cache & Locking | Redis 7 (`spring-boot-starter-data-redis`) |
| Message Broker | Apache Kafka `4.1.0` (KRaft mode — Zookeeper unused) |
| Authentication | Spring Security + JWT (`jjwt 0.11.5`, HS256, 24h expiry) |
| Email | `spring-boot-starter-mail` + MailHog (local SMTP) |
| Infrastructure | Docker Compose (`v3.8`) |
| Build Tool | Maven |

---

## Core Engineering Concepts

### 1. Idempotency
Every payment request supplies a unique `idempotencyKey` in the JSON body:
1. Check Redis key `idempotency:<idempotencyKey>` first.
2. If Redis misses, check PostgreSQL (`existsByIdempotencyKey`). If found, warm Redis (24h TTL) and return the existing record.
3. After a successful payment, store `transaction.id` in Redis with a 24-hour TTL.

### 2. Distributed Locking
Before calling Account Service to debit the sender, `DistributedLockService` executes:
```text
SET lock:payment:<senderId> "LOCKED" NX EX 30
```
If lock acquisition fails, the transaction is marked `FAILED`. The lock is released inside a `finally` block.

### 3. Payment Pipeline (`TransactionService.java`)
1. Validate JWT via `JwtAuthFilter`.
2. Check Redis idempotency cache → Postgres fallback.
3. Save `Transaction` with status `PENDING`.
4. Acquire Redis distributed lock for `senderId`.
5. Debit sender (`POST http://localhost:8081/api/accounts/{senderId}/withdraw?amount={amount}`).
6. Credit receiver (`POST http://localhost:8081/api/accounts/{receiverId}/deposit?amount={amount}`).
7. Mark transaction `SUCCESS` and cache idempotency key in Redis (24h).
8. Fetch sender & receiver emails (`GET /api/accounts/{id}`).
9. Publish JSON event to Kafka topic `payment-events`.
10. On any exception, mark `FAILED` (`@Transactional(noRollbackFor = RuntimeException.class)` commits the failure record).
11. Release Redis lock in `finally`.

### 4. Event-Driven Notifications
`notification-service` listens on `payment-events` (`group-id: notification-group`, `auto-offset-reset: earliest`) and sends two plain-text emails from `noreply@darshanpc.com`:
- **Sender subject:** `Payment Sent - <receiverEmail>`
- **Receiver subject:** `Payment Received - <senderEmail>`

Failures during SMTP delivery are caught and logged without affecting transaction processing.

### 5. JWT Authentication
- Signed with HS256 using a shared `jwt.secret` configured identically in `account-service` and `transaction-service`.
- Token claims: `sub` (email), `iat`, `exp` (`86400000` ms / 24h).
- `JwtAuthFilter` validates incoming `Authorization: Bearer <token>` headers on protected endpoints.

---

## API Reference (Actual Implementation)

### Account Service (`http://localhost:8081`)

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| `POST` | `/auth/login` | Public | Email-only login (`{ "email": "..." }`) → `{ "token", "email" }` |
| `POST` | `/api/accounts` | **JWT Required** | Create wallet (`{ "name", "email", "initialBalance" }`) → `201 Created` |
| `GET` | `/api/accounts/{id}` | JWT Required | Get wallet by UUID → `AccountResponse` |
| `POST` | `/api/accounts/{id}/deposit?amount=` | JWT Required | Add funds → `AccountResponse` |
| `POST` | `/api/accounts/{id}/withdraw?amount=` | JWT Required | Deduct funds → `AccountResponse` |

### Transaction Service (`http://localhost:8082`)

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| `POST` | `/api/transactions` | JWT Required | Process payment (`TransactionRequest`) → `201 Created` (`TransactionResponse`) |
| `GET` | `/api/transactions/{id}` | JWT Required | Get transaction by UUID *(see Known Limitations below)* |

### Notification Service (`http://localhost:8083`)
No REST endpoints — Kafka consumer only.

### Example Payment Request

```http
POST http://localhost:8082/api/transactions
Authorization: Bearer <jwt-token>
Content-Type: application/json

{
  "senderId": "550e8400-e29b-41d4-a716-446655440000",
  "receiverId": "660e8400-e29b-41d4-a716-446655440001",
  "amount": 500.00,
  "idempotencyKey": "txn-001"
}
```

### Example Payment Response (`201 Created`)

```json
{
  "id": "770e8400-e29b-41d4-a716-446655440002",
  "senderId": "550e8400-e29b-41d4-a716-446655440000",
  "receiverId": "660e8400-e29b-41d4-a716-446655440001",
  "amount": 500.00,
  "status": "SUCCESS",
  "idempotencyKey": "txn-001",
  "createdAt": "2026-12-21T17:49:31.123456"
}
```

---

## Quick Start

See the full step-by-step instructions in [SETUP.md](SETUP.md).

```bash
# 1. Start infrastructure
docker-compose up -d

# 2. Run services (separate terminals)
cd payment-processing-account-service && mvn spring-boot:run
cd payment-processing-transaction-service && mvn spring-boot:run
cd payment-processing-notification-service && mvn spring-boot:run
```

Open MailHog at [http://localhost:8025](http://localhost:8025) to inspect dispatched emails.

---

## Known Limitations & Roadmap

Current implementation gaps documented honestly for anyone running or extending the system:

- **No API Gateway / CORS:** Clients call `:8081` and `:8082` directly; add Spring Cloud Gateway or CORS for browser production builds.
- **Internal `RestTemplate` auth header:** `TransactionService` currently calls `account-service` without forwarding the caller's `Authorization: Bearer` header, causing `403` on debit/credit/email lookup calls.
- **`GET /api/transactions/{id}` binding:** `TransactionController` currently uses `@RequestBody UUID id` instead of `@PathVariable UUID id`.
- **Auth hardening:** Login is email-only (no password hashing), `POST /api/accounts` requires a JWT (blocking public self-signup), no `/api/accounts/me` endpoint, and no account ownership checks (IDOR).
- **Error handling:** No `@RestControllerAdvice` — unhandled `RuntimeException`s return HTTP `500` instead of `400`/`404`/`409`.
- **Validation:** Missing `@Valid` on `LoginController` and `TransactionController`; missing positive-amount check on deposit/withdraw `amount`.
- **Consistency:** No compensating refund if debit succeeds and credit fails; Redis lock uses static value `"LOCKED"` and unconditional `delete` instead of owner-safe Lua release; `FAILED` idempotency keys are cached and block retries.
- **Hardcoded config:** `application.yml` files hardcode `localhost` JDBC URLs, DB credentials, and `jwt.secret` rather than reading environment variables.
- **Missing APIs:** No `GET /api/transactions` (paginated history), no `GET /api/accounts` search, and no REST/WebSocket notification feed.
- **Unused compose service:** `zookeeper` is still defined in `docker-compose.yml` even though `apache/kafka:4.1.0` runs in KRaft mode.

---

## Design Decisions

- **Separate databases per service:** Prevents schema coupling and keeps service boundaries clean.
- **Redis for locking and idempotency:** Atomic `SET NX EX` prevents concurrent race conditions per sender and fast O(1) duplicate detection reduces Postgres load.
- **Kafka for notifications:** Decouples email latency and SMTP outages completely from payment execution.
- **MailHog for local development:** Provides zero-cost SMTP testing with a visual inbox UI on port `8025`.
