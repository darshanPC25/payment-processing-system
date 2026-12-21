# Setup Guide — darshanPay Payment Processing System

Complete local setup guide aligned with the **actual** configuration and behavior of all services.

---

## Prerequisites

| Tool | Version | Download |
|---|---|---|
| Java | 17+ | [adoptium.net](https://adoptium.net) |
| Maven | 3.8+ | [maven.apache.org](https://maven.apache.org) |
| Docker Desktop | Latest | [docker.com](https://www.docker.com/products/docker-desktop) |
| Git | Latest | [git-scm.com](https://git-scm.com) |
| Node.js (optional, for frontend) | 18+ | [nodejs.org](https://nodejs.org) |

---

## Step 1 — Clone All Backend Repositories

Inside a workspace folder (for example, `Desktop/Project`):

```bash
git clone https://github.com/darshanPC25/payment-processing-system.git
git clone https://github.com/darshanPC25/payment-processing-account-service.git
git clone https://github.com/darshanPC25/payment-processing-transaction-service.git
git clone https://github.com/darshanPC25/payment-processing-notification-service.git
git clone https://github.com/darshanPC25/payment-processing-frontend.git
```

---

## Step 2 — Start Infrastructure with Docker

From inside `payment-processing-system`:

```bash
docker-compose up -d
```

Containers started by `docker-compose.yml`:

| Container | Image | Host Port | Purpose |
|---|---|---|---|
| `postgres-account` | `postgres:15` | `5434` | Account Service database (`account_db`) |
| `postgres-transaction` | `postgres:15` | `5435` | Transaction Service database (`transaction_db`) |
| `redis` | `redis:7` | `6379` | Distributed lock & idempotency cache |
| `kafka` | `apache/kafka:4.1.0` | `9092` | Message broker (KRaft mode) |
| `zookeeper` | `confluentinc/cp-zookeeper:7.5.0` | `2181` | **Unused** (Kafka runs in KRaft mode) |
| `mailhog` | `mailhog/mailhog` | `1025` / `8025` | Local SMTP server & Web UI |

Verify containers are healthy:

```bash
docker ps
```

---

## Step 3 — Configuration Notes

Each Spring Boot service **currently hardcodes** its local settings in `src/main/resources/application.yml` (`localhost:5434`, `localhost:5435`, `localhost:6379`, `localhost:9092`, `admin`/`admin123`, and `jwt.secret`).

- You do **not** need `.env` files to run locally with the default `docker-compose.yml`.
- If you customize DB URLs, credentials, or `jwt.secret`, update `application.yml` in **both** `account-service` and `transaction-service` so the JWT signing secret stays identical across both services.
- For production deployments, externalize all credentials and `jwt.secret` to environment variables (`${DB_URL}`, `${DB_USERNAME}`, `${DB_PASSWORD}`, `${JWT_SECRET}`).

---

## Step 4 — Start the Microservices

Start each service in a **separate terminal window** in this order:

**Terminal 1 — Account Service (`:8081`)**
```bash
cd payment-processing-account-service
mvn spring-boot:run
```

**Terminal 2 — Transaction Service (`:8082`)**
```bash
cd payment-processing-transaction-service
mvn spring-boot:run
```

**Terminal 3 — Notification Service (`:8083`)**
```bash
cd payment-processing-notification-service
mvn spring-boot:run
```

> Tip: On Windows PowerShell, Maven Wrapper (`.\mvnw.cmd spring-boot:run`) can be used if Maven isn't installed globally.

---

## Step 5 — Verify Account Service Is Responding

> **Important:** The actual login endpoint is **`POST /auth/login`** (not `/api/auth/login`).

```bash
curl -i -X POST http://localhost:8081/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"missing@example.com"}'
```

**Expected right now:** HTTP **`500 Internal Server Error`** (because `AccountService` throws an unhandled `RuntimeException("Account not found with email: ...")` and there is no `@RestControllerAdvice` yet). Receiving that JSON error confirms Account Service and PostgreSQL are connected and responding.

---

## Step 6 — Testing the Payment Flow

### Important Current Limitations
Before testing end-to-end payments in Postman/curl, note three current backend behaviors:
1. **`POST /api/accounts` requires a valid JWT** (`SecurityConfig` only permits `/auth/**`). For initial local seeding, you can either temporarily permit `POST /api/accounts` or insert seed rows directly into `account_db.accounts` via `psql`/DBeaver.
2. **`TransactionService` omits the `Authorization` header** when calling `account-service` via `RestTemplate`, so debit/credit/email calls fail with `403` until `Authorization` forwarding (or service auth) is added.
3. **`GET /api/transactions/{id}` uses `@RequestBody UUID id`** instead of `@PathVariable UUID id`, so standard `GET` requests without a body return `400`.

### 1. Login to obtain a JWT token

```bash
curl -X POST http://localhost:8081/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@example.com"}'
```

Response (`200 OK`):
```json
{
  "token": "eyJhbGciOiJIUzI1NiJ9...",
  "email": "alice@example.com"
}
```

### 2. Create a wallet (requires Bearer JWT)

```bash
curl -X POST http://localhost:8081/api/accounts \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <your-jwt-token>" \
  -d '{
    "name": "Bob",
    "email": "bob@example.com",
    "initialBalance": 500.00
  }'
```

### 3. Get wallet details

```bash
curl http://localhost:8081/api/accounts/<account-uuid> \
  -H "Authorization: Bearer <your-jwt-token>"
```

### 4. Deposit or withdraw funds

```bash
curl -X POST "http://localhost:8081/api/accounts/<account-uuid>/deposit?amount=250.00" \
  -H "Authorization: Bearer <your-jwt-token>"

curl -X POST "http://localhost:8081/api/accounts/<account-uuid>/withdraw?amount=100.00" \
  -H "Authorization: Bearer <your-jwt-token>"
```

### 5. Process a payment

```bash
curl -X POST http://localhost:8082/api/transactions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <your-jwt-token>" \
  -d '{
    "senderId": "<alice-account-uuid>",
    "receiverId": "<bob-account-uuid>",
    "amount": 200.00,
    "idempotencyKey": "txn-001"
  }'
```

### 6. Test idempotency

Resend the exact same `POST /api/transactions` payload with `"idempotencyKey": "txn-001"`. Transaction Service returns the existing transaction record instead of reprocessing it.

### 7. Inspect dispatched emails

Open [http://localhost:8025](http://localhost:8025) in your browser to view the sender and receiver confirmation emails in MailHog.

---

## Step 7 — Run the darshanPay Frontend (Optional)

Clone (if you skipped it in Step 1) and run [payment-processing-frontend](https://github.com/darshanPC25/payment-processing-frontend):

```bash
git clone https://github.com/darshanPC25/payment-processing-frontend.git
cd payment-processing-frontend
npm install --legacy-peer-deps
npm run dev
```

Frontend runs at [http://localhost:5173](http://localhost:5173) and proxies `/auth`, `/api/accounts` → `:8081` and `/api/transactions` → `:8082` automatically (avoiding local CORS issues).

---

## Ports Reference

| Service | Port |
|---|---|
| Frontend Dev Server (Vite) | `5173` |
| Account Service | `8081` |
| Transaction Service | `8082` |
| Notification Service | `8083` |
| PostgreSQL (`account_db`) | `5434` |
| PostgreSQL (`transaction_db`) | `5435` |
| Redis | `6379` |
| Kafka (KRaft) | `9092` |
| Zookeeper (unused) | `2181` |
| MailHog Web UI | `8025` |
| MailHog SMTP | `1025` |

---

## Stopping Everything

Stop each Spring Boot service (and Vite dev server) with `Ctrl+C`.

Stop Docker containers (keeping database data):

```bash
docker-compose down
```

Stop Docker containers and **delete all persisted data volumes**:

```bash
docker-compose down -v
```

---

## Troubleshooting

**Docker containers fail to start**
Ensure Docker Desktop is fully running before running `docker-compose up -d`.

**Port conflict on `5432`**
Local PostgreSQL uses `5432`. This project maps Docker Postgres instances to `5434` and `5435` to avoid conflicts.

**PostgreSQL timezone error (`invalid value for parameter "TimeZone": "Asia/Calcutta"`)**
All three Spring Boot `main()` methods already call `TimeZone.setDefault(TimeZone.getTimeZone("UTC"))` before `SpringApplication.run(...)`. Ensure you are running the latest code from each repo.

**Missing JWT returns `403` instead of `401`**
Expected with the current Spring Security configuration (no custom `AuthenticationEntryPoint` is configured).

**Kafka consumer not receiving events**
Verify Kafka is up (`docker ps`) and inspect or reset the topic:
```bash
docker exec -it kafka /opt/kafka/bin/kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --list
```
*(Note: the `apache/kafka:4.1.0` image ships CLI tools under `/opt/kafka/bin/`.)*
