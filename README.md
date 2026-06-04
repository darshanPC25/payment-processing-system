# Distributed Payment Processing System

A production-grade distributed payment platform built with Java and Spring Boot, designed around microservices architecture. The system handles wallet management, real-time payment processing, distributed locking, idempotency, event-driven notifications, and JWT-based authentication — all running as independent, containerized services.

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Services](#services)
- [Tech Stack](#tech-stack)
- [Core Engineering Concepts](#core-engineering-concepts)
- [Getting Started](#getting-started)
- [API Reference](#api-reference)
- [Design Decisions](#design-decisions)

---

## Overview

This system simulates a real-world payment platform where users can:
- Create wallets and manage balances
- Send money between accounts atomically
- Receive real-time email notifications on payment events
- Authenticate securely using JWT tokens

Every payment goes through idempotency checks, distributed locking, and event-driven processing — the same patterns used in production fintech systems at companies like Razorpay and Paytm.

---

## Architecture

### High Level Design

![High Level Design](docs/HLD-payment-processing-system.png)

The system follows a **microservices architecture** with clear service boundaries. Each service owns its data, communicates over well-defined interfaces, and can be deployed, scaled, and failed independently.

```
Client
  └── API Gateway (JWT Auth + Routing)
        ├── Account Service  ──► Account Database
        └── Transaction Service ──► Transaction Database
                │                ──► Cache (Redis)
                │
            Message Broker (Kafka)
                │
        Notification Service ──► Mail Server
```

**Key architectural decisions:**
- Each service has its own dedicated database — no shared DB
- Services communicate via REST for synchronous calls and Kafka for async events
- Redis sits as a shared cache layer for distributed locking and idempotency
- The API Gateway is the single entry point — clients never talk directly to services

---

## Services

### Account Service
**Repo:** [payment-processing-account-service](https://github.com/darshanPC25/payment-processing-account-service)

Owns all wallet and user account data. Responsible for:
- Creating wallets with an initial balance
- Depositing and withdrawing funds
- Authenticating users and issuing JWT tokens

**LLD:**

![Account Service LLD](docs/LLD-account-service.png)

All incoming requests pass through a JWT filter before reaching business logic. The auth endpoint is publicly accessible — every other endpoint requires a valid token. Account data is persisted in a dedicated PostgreSQL instance.

---

### Transaction Service
**Repo:** [payment-processing-transaction-service](https://github.com/darshanPC25/payment-processing-transaction-service)

The core of the payment platform. Processes all money movements between accounts. Responsible for:
- Validating and processing payments
- Enforcing idempotency — same payment request never processes twice
- Acquiring distributed locks to prevent double spending
- Publishing payment events to Kafka after successful transactions

**LLD:**

![Transaction Service LLD](docs/LLD-transection-service.png)

Every payment request goes through a multi-layer pipeline:
1. JWT validation
2. Redis idempotency check (fast path — no DB hit for duplicates)
3. Postgres idempotency fallback (for cache misses)
4. Redis distributed lock acquisition (prevents concurrent processing for the same sender)
5. Debit sender via Account Service REST call
6. Credit receiver via Account Service REST call
7. Mark transaction SUCCESS in DB
8. Cache idempotency key in Redis (TTL 24h)
9. Publish payment event to Kafka
10. Release distributed lock (always in `finally` block)

---

### Notification Service
**Repo:** [payment-processing-notification-service](https://github.com/darshanPC25/payment-processing-notification-service)

Completely decoupled from the payment flow. Listens to Kafka payment events and sends email notifications to both sender and receiver. Responsible for:
- Consuming payment events from Kafka
- Sending confirmation emails to sender and receiver
- Handling email delivery failures gracefully without affecting payment processing

**LLD:**

![Notification Service LLD](docs/LLD-notification-service.png)

Because this service is decoupled via Kafka, a failure here has zero impact on payment processing. The transaction service does not wait for notifications — it fires and forgets.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Language | Java 17 |
| Framework | Spring Boot 3.2 |
| Databases | PostgreSQL (one per service) |
| Cache | Redis |
| Message Broker | Apache Kafka |
| Authentication | JWT (jjwt 0.11.5) |
| Email | MailHog (local SMTP simulation) |
| Containerization | Docker Compose |
| Build Tool | Maven |

---

## Core Engineering Concepts

### Idempotency
Every payment request carries a unique `idempotencyKey`. If the same key is seen again:
1. Redis is checked first — O(1) lookup, no DB hit
2. If Redis misses (cache eviction, restart), Postgres is checked as a fallback
3. The existing transaction is returned without reprocessing

This guarantees that network retries and client-side duplicate submissions never result in double charges.

### Distributed Locking
Before processing any payment, a Redis lock is acquired on the sender's account ID using `SET NX` (set if not exists) with a 30-second TTL. This prevents two concurrent requests from simultaneously reading the same balance and both passing the funds check. The lock is always released in a `finally` block — even if the payment fails midway.

### Fault Tolerance
If the transaction service crashes after debiting the sender but before crediting the receiver, the transaction is marked `FAILED` in the database. The `@Transactional(noRollbackFor = RuntimeException.class)` annotation ensures the FAILED status is persisted even when an exception is thrown, giving full visibility into partial failures.

### Event-Driven Architecture
After a successful payment, the transaction service publishes a payment event to Kafka. The notification service consumes this event independently. This decoupling means:
- The notification service can be down without affecting payments
- Notification logic can be changed without touching payment code
- New consumers (analytics, audit logs) can be added without modifying existing services

### JWT Authentication
Users authenticate via the Account Service and receive a JWT token signed with a shared secret. Every protected endpoint in every service validates this token via a `JwtAuthFilter` that runs before Spring Security's filter chain. The token carries the user's email as the subject and expires after 24 hours.

---

## Getting Started

### Prerequisites
- Docker Desktop
- Java 17+
- Maven

### 1. Start Infrastructure

```bash
docker-compose up -d
```

This starts:
- PostgreSQL for Account Service (port 5434)
- PostgreSQL for Transaction Service (port 5435)
- Redis (port 6379)
- Kafka + Zookeeper (port 9092)
- MailHog (port 8025 for UI, 1025 for SMTP)

### 2. Start Services

Clone and run each service in a separate terminal:

**Account Service**
```bash
git clone https://github.com/darshanPC25/payment-processing-account-service.git
cd payment-processing-account-service
mvn spring-boot:run
```

**Transaction Service**
```bash
git clone https://github.com/darshanPC25/payment-processing-transaction-service.git
cd payment-processing-transaction-service
mvn spring-boot:run
```

**Notification Service**
```bash
git clone https://github.com/darshanPC25/payment-processing-notification-service.git
cd payment-processing-notification-service
mvn spring-boot:run
```

> Start Account Service first — Transaction Service depends on it for debit/credit calls.

### 3. View Emails

Open [http://localhost:8025](http://localhost:8025) to see emails in MailHog.

---

## API Reference

### Account Service (port 8081)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/api/auth/login` | No | Login and get JWT token |
| POST | `/api/accounts` | Yes | Create a wallet |
| GET | `/api/accounts/{id}` | Yes | Get wallet details |
| POST | `/api/accounts/{id}/deposit` | Yes | Deposit funds |
| POST | `/api/accounts/{id}/withdraw` | Yes | Withdraw funds |

### Transaction Service (port 8082)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/api/transactions` | Yes | Process a payment |
| GET | `/api/transactions/{id}` | Yes | Get transaction details |

### Example Payment Request

```json
POST /api/transactions
Authorization: Bearer <jwt-token>

{
  "senderId": "uuid-of-sender",
  "receiverId": "uuid-of-receiver",
  "amount": 500.00,
  "idempotencyKey": "unique-request-id"
}
```

---

## Design Decisions

**Why separate databases per service?**
Shared databases create tight coupling — a schema change in one service can break another. Separate databases enforce true service independence and allow each service to choose the right schema for its data.

**Why Redis for both locking and idempotency?**
Redis `SET NX` (set if not exists) is atomic at the server level — no race conditions. TTL support means locks and idempotency keys automatically expire. And Redis is fast enough that the extra round-trip adds negligible latency compared to the Postgres calls that follow.

**Why Kafka instead of direct REST calls for notifications?**
A direct REST call from Transaction Service to Notification Service would create a dependency — if Notification Service is slow or down, payments slow down or fail. Kafka decouples them completely. The transaction service publishes and moves on. Notifications happen eventually, independently.

**Why MailHog instead of a real email provider?**
MailHog simulates a real SMTP server locally with zero cost, zero credentials, and a visual inbox UI. It follows the same pattern used in production CI/CD pipelines — the application code is identical to production, only the SMTP server address changes.
