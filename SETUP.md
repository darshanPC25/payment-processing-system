# Setup Guide

Complete step-by-step guide to run the Distributed Payment Processing System locally.

---

## Prerequisites

Make sure you have these installed before starting:

| Tool | Version | Download |
|---|---|---|
| Java | 17+ | [adoptium.net](https://adoptium.net) |
| Maven | 3.8+ | [maven.apache.org](https://maven.apache.org) |
| Docker Desktop | Latest | [docker.com](https://www.docker.com/products/docker-desktop) |
| Git | Latest | [git-scm.com](https://git-scm.com) |
| Postman | Latest | [postman.com](https://www.postman.com) |

---

## Step 1 — Clone All Repositories

Create a folder for the project and clone all repos:

```bash
mkdir payment-processing-system
cd payment-processing-system

git clone https://github.com/darshanPC25/payment-processing-account-service.git
git clone https://github.com/darshanPC25/payment-processing-transaction-service.git
git clone https://github.com/darshanPC25/payment-processing-notification-service.git
```

---

## Step 2 — Start Infrastructure with Docker

The `docker-compose.yml` in this repo starts all required infrastructure services.

```bash
docker-compose up -d
```

This starts the following containers:

| Container | Purpose | Port |
|---|---|---|
| `postgres-account` | Account Service database | 5434 |
| `postgres-transaction` | Transaction Service database | 5435 |
| `redis` | Distributed lock + idempotency cache | 6379 |
| `zookeeper` | Kafka coordination | 2181 |
| `kafka` | Message broker | 9092 |
| `mailhog` | Local SMTP + email UI | 8025 / 1025 |

Verify all containers are running:

```bash
docker ps
```

You should see 6 containers with status `Up`.

---

## Step 3 — Configure Environment Variables

Each service reads database credentials from environment variables. Create a `.env` file in each service folder.

**account-service/.env**
```env
DB_URL=jdbc:postgresql://localhost:5434/account_db
DB_USERNAME=admin
DB_PASSWORD=admin123
```

**transaction-service/.env**
```env
DB_URL=jdbc:postgresql://localhost:5435/transaction_db
DB_USERNAME=admin
DB_PASSWORD=admin123
```

> The notification service does not need a `.env` file — it only connects to Kafka and MailHog.

---

## Step 4 — Start Services

Start each service in a **separate terminal window**. Start them in this order — Transaction Service depends on Account Service being up first.

**Terminal 1 — Account Service**
```bash
cd payment-processing-account-service
mvn spring-boot:run
```
Runs on: `http://localhost:8081`

**Terminal 2 — Transaction Service**
```bash
cd payment-processing-transaction-service
mvn spring-boot:run
```
Runs on: `http://localhost:8082`

**Terminal 3 — Notification Service**
```bash
cd payment-processing-notification-service
mvn spring-boot:run
```
Runs on: `http://localhost:8083`

---

## Step 5 — Verify Everything is Running

Check each service is up:

```bash
curl http://localhost:8081/api/auth/login -X POST \
  -H "Content-Type: application/json" \
  -d '{"email":"test@test.com"}'
```

Expected: `404` (account not found) — this means the service is running and responding.

---

## Step 6 — Test the Full Flow

### 1. Create two accounts

```
POST http://localhost:8081/api/accounts
Content-Type: application/json

{
  "name": "Alice",
  "email": "alice@example.com",
  "initialBalance": 1000.00
}
```

```
POST http://localhost:8081/api/accounts
Content-Type: application/json

{
  "name": "Bob",
  "email": "bob@example.com",
  "initialBalance": 500.00
}
```

Save the `id` from each response.

### 2. Login to get JWT token

```
POST http://localhost:8081/api/auth/login
Content-Type: application/json

{
  "email": "alice@example.com"
}
```

Copy the `token` from the response.

### 3. Process a payment

```
POST http://localhost:8082/api/transactions
Content-Type: application/json
Authorization: Bearer <your-token>

{
  "senderId": "<alice-account-id>",
  "receiverId": "<bob-account-id>",
  "amount": 200.00,
  "idempotencyKey": "txn-001"
}
```

### 4. Check emails

Open [http://localhost:8025](http://localhost:8025) in your browser.

You should see 2 emails:
- Payment sent confirmation to Alice
- Payment received confirmation to Bob

### 5. Test idempotency

Send the exact same payment request again with the same `idempotencyKey: "txn-001"`.

The system should return the same transaction response without processing the payment again.

---

## Ports Reference

| Service | Port |
|---|---|
| Account Service | 8081 |
| Transaction Service | 8082 |
| Notification Service | 8083 |
| PostgreSQL (Account) | 5434 |
| PostgreSQL (Transaction) | 5435 |
| Redis | 6379 |
| Kafka | 9092 |
| MailHog UI | 8025 |
| MailHog SMTP | 1025 |

---

## Stopping Everything

Stop all Spring Boot services with `Ctrl+C` in each terminal.

Stop all Docker containers:

```bash
docker-compose down
```

To also delete all data (databases, Kafka topics):

```bash
docker-compose down -v
```

---

## Common Issues

**Docker containers not starting**
Make sure Docker Desktop is fully running — wait for the whale icon in the taskbar to stop animating before running `docker-compose up`.

**Port conflict on 5432**
If you have a local PostgreSQL installed, it occupies port 5432. Our Docker containers use 5434 and 5435 to avoid this conflict.

**Timezone error on startup**
If you see `invalid value for parameter "TimeZone": "Asia/Calcutta"`, make sure `TimeZone.setDefault(TimeZone.getTimeZone("UTC"))` is the first line in your `main` method.

**Kafka consumer not receiving events**
If the notification service isn't receiving events, delete the Kafka topic and retry:
```bash
docker exec -it kafka /usr/bin/kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --delete --topic payment-events
```