# darshanPay — Distributed Payment Processing System

![Home: the balance, shown as the notes it would be in cash, with the latest activity below](docs/screenshots/home.png)

A distributed payment processing platform built with **Java 17** and **Spring Boot 4.0.6** microservices, paired with a React + Vite frontend (**darshanPay**). The system implements wallet management, payment processing, Redis-backed idempotency and distributed locking, Kafka event-driven email notifications, and stateless HS256 JWT authentication.

---

## Table of Contents

- [Overview](#overview)
- [Screenshots](#screenshots)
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
- **Account Service** owns accounts, passwords, balances and login tokens, and moves money between accounts atomically.
- **Transaction Service** runs payments and refunds, with idempotency, a per-sender Redis lock, automatic reconciliation and a transactional outbox for events.
- **Notification Service** consumes `payment-events` from Kafka and emails both sides via MailHog SMTP.
- **Frontend (darshanPay Web App)** lets people open an account, pay by email, see their activity and refund payments. Balances update by themselves when money arrives.

---

## Screenshots

The names, amounts and dates below are demo data.

### Send money

Every amount is shown as notes, each in the colour of the real denomination and its true relative length. You review the payment before anything is sent.

| Review | Sent |
|---|---|
| ![Review page: Send ₹770.00 to Ravi Kumar?](docs/screenshots/send-review.png) | ![Confirmation: Sent to Ravi Kumar](docs/screenshots/send-done.png) |

### Receive money

The receiver's balance and activity update within a few seconds, with no refresh. They can open the receipt and refund the payment.

| Money arrives | Receipt |
|---|---|
| ![Home page with the message: You received ₹770.00](docs/screenshots/money-received.png) | ![Receipt with Download, Print and Refund buttons](docs/screenshots/receipt.png) |

### Activity

Reads like a passbook, with money in and money out in separate columns.

![Activity page with filters and a list of payments grouped by day](docs/screenshots/activity.png)

### Sign in and open an account

| Sign in | Open an account |
|---|---|
| ![Sign-in page](docs/screenshots/sign-in.png) | ![Account form with the opening balance shown as notes](docs/screenshots/open-account.png) |

### Phone and dark mode

![Home, Send money and Activity on a phone](docs/screenshots/phone.png)

![Home page in dark mode](docs/screenshots/home-dark.png)

### Email confirmations

Both people get an email after every payment and refund. Locally they arrive in MailHog.

![MailHog showing payment and refund emails for two demo users](docs/screenshots/emails.png)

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
        NS["Notification Service\n:8083\n(/health only)"]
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
    TS -->|"POST /internal/transfers\n(service key)"| AS
    TS -->|"Outbox publisher"| Kafka
    Kafka -->|"@KafkaListener\ngroup: notification-group"| NS
    NS -->|"JavaMailSender"| MailHog
```

**Key architectural properties:**
- **Database per service:** `account_db` (`:5434`) and `transaction_db` (`:5435`) are completely isolated.
- **Sync + Async communication:** One synchronous, repeatable REST call from Transaction Service to Account Service; asynchronous Kafka events (`payment-events`) to Notification Service.
- **Shared Redis layer:** Used by Transaction Service for idempotency lookups (24h TTL) and per-sender distributed locks (30s TTL).

---

## Repositories & Services

| Component | Repository | Port | Responsibility |
|---|---|---|---|
| System Infra & Docs | `payment-processing-system` (this repo) | — | Docker Compose, architecture diagrams, setup guide |
| Account Service | [payment-processing-account-service](https://github.com/darshanPC25/payment-processing-account-service) | `8081` | Accounts, passwords, balances, ledger, atomic transfers, JWT |
| Transaction Service | [payment-processing-transaction-service](https://github.com/darshanPC25/payment-processing-transaction-service) | `8082` | Payments, refunds, history, reconciliation, Kafka producer |
| Notification Service | [payment-processing-notification-service](https://github.com/darshanPC25/payment-processing-notification-service) | `8083` | Kafka consumer, emails, retries, dead-letter topic |
| Frontend (darshanPay Web) | [payment-processing-frontend](https://github.com/darshanPC25/payment-processing-frontend) | `5173` (dev) | React 19 + Vite app for accounts, payments, activity and receipts |

### Account Service LLD
![Account Service LLD](docs/LLD-account-service.png)

### Transaction Service LLD

> The diagram predates the atomic transfer: debit and credit are now one call to `/internal/transfers`, and events are published from the outbox table.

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
| Message Broker | Apache Kafka `4.1.0` (KRaft mode) |
| Authentication | Spring Security + JWT (`jjwt 0.11.5`, HS256, 24h expiry) |
| Email | `spring-boot-starter-mail` + MailHog (local SMTP) |
| Infrastructure | Docker Compose |
| Migrations | Flyway |
| Frontend | React 19, Vite 6, Tailwind CSS 4 |
| Build Tool | Maven |

---

## Core Engineering Concepts

- **Atomic transfers.** Account Service debits, credits and writes ledger entries in one database transaction, with row locks. There is no moment when money has left one account and not reached the other.
- **Idempotency.** Each payment has a key that is unique in PostgreSQL (Redis is only a shortcut). Between services, the transaction id is the reference, so repeating a transfer returns the first outcome.
- **Unknown is not failed.** If Account Service does not answer, the payment stays `PENDING`. A reconciliation job repeats the same transfer until there is a definite answer.
- **Transactional outbox.** The event is saved in the same commit as the payment's success, then sent to Kafka. A Kafka outage delays emails but loses none.
- **Distributed lock.** One payment at a time per sender. The lock holds a random token and only its holder can release it.
- **Security.** BCrypt passwords, HS256 JWTs, ownership checks on every account and transaction, and a separate key for service-to-service calls.

---

## API Reference (Actual Implementation)

| Service | Method | Path | Access |
|---|---|---|---|
| Account | POST | `/api/accounts` | Public sign-up |
| Account | POST | `/auth/login` | Public |
| Account | GET | `/api/accounts/me` | JWT |
| Account | GET | `/api/accounts/{id}` | JWT, own account |
| Account | GET | `/api/accounts/lookup?email=` | JWT |
| Account | POST | `/api/accounts/{id}/deposit?amount=` | JWT, own account |
| Account | POST | `/api/accounts/{id}/withdraw?amount=` | JWT, own account |
| Account | POST | `/internal/transfers` | Service key |
| Transaction | POST | `/api/transactions` | JWT, own account as sender |
| Transaction | GET | `/api/transactions` | JWT, own history |
| Transaction | GET | `/api/transactions/summary` | JWT |
| Transaction | GET | `/api/transactions/{id}` | JWT, sender or receiver |
| Transaction | POST | `/api/transactions/{id}/refund` | JWT, receiver |
| All three | GET | `/health` | Public |

Request fields, status codes and error codes are in each service's README.

---

## Quick Start

You need Java 17+, Node 18+ and Docker Desktop, with all five repositories cloned side by side.

```powershell
# Windows, from this folder
powershell -ExecutionPolicy Bypass -File .\start-local.ps1
```

```bash
# macOS / Linux
bash start-local.sh
```

On Windows you can also double-click `start-local.cmd`.

The first run creates `.env` with random secrets. Then open http://localhost:5173 for the app and http://localhost:8025 for emails.

Test the running system:

```bash
node scripts/e2e-test.mjs
```

Step-by-step instructions, VS Code steps and troubleshooting are in [SETUP.md](SETUP.md).

---

## Known Limitations & Roadmap

- **Demo money.** Deposits and opening balances come from nowhere; no bank or payment gateway is connected.
- **No login rate limiting.** Add it before exposing the system to the internet.
- **Email lookup.** Any signed-in user can check whether an exact email has an account and see that person's name.
- **No API Gateway.** The HLD shows one, but the browser calls both services directly (CORS is configured, and Vite proxies in development).
- **No token refresh or revocation, email verification or password reset.**
- **Refunds are full only.**
- **Activity shows account IDs, not names.** Transactions do not carry the names of the people involved.
- **No notification history.** The app announces money that arrives while it is open, by checking every 4 seconds. Notification Service stores nothing.
- **Dead-letter topic is not monitored.** Check `payment-events-dlt` by hand.

---

## Design Decisions

- **Separate databases per service:** Prevents schema coupling and keeps service boundaries clean.
- **PostgreSQL for correctness, Redis for speed:** Unique keys and row locks guarantee the result; Redis turns away duplicates early.
- **Kafka for notifications:** Decouples email latency and SMTP outages completely from payment execution.
- **MailHog for local development:** Provides zero-cost SMTP testing with a visual inbox UI on port `8025`.
