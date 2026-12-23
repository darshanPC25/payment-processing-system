# Setup Guide

How to run darshanPay on your own computer, from cloning to a first payment.

- [1. Install what you need](#1-install-what-you-need)
- [2. Clone the repositories](#2-clone-the-repositories)
- [3. Start the system](#3-start-the-system)
- [4. Check that it works](#4-check-that-it-works)
- [5. Make a first payment](#5-make-a-first-payment)
- [Run the tests](#run-the-tests)
- [Stop](#stop)
- [Ports](#ports)
- [Settings](#settings)
- [Upgrading from the earlier version](#upgrading-from-the-earlier-version)
- [Troubleshooting](#troubleshooting)

## 1. Install what you need

| Tool | Version |
|---|---|
| Java | 17 or newer |
| Node.js | 18 or newer |
| Docker Desktop | with Compose 2.20 or newer |
| Git | any recent version |

You don't need Maven. Each service includes the Maven wrapper.

## 2. Clone the repositories

Put all five in the same folder. They find each other by these names.

```bash
git clone https://github.com/darshanPC25/payment-processing-system.git
git clone https://github.com/darshanPC25/payment-processing-account-service.git
git clone https://github.com/darshanPC25/payment-processing-transaction-service.git
git clone https://github.com/darshanPC25/payment-processing-notification-service.git
git clone https://github.com/darshanPC25/payment-processing-frontend.git
```

## 3. Start the system

Start Docker Desktop, then choose **one** of these three ways. The first start takes several minutes while images and libraries download.

### A. With the start script

From the `payment-processing-system` folder:

```powershell
# Windows (or double-click start-local.cmd)
powershell -ExecutionPolicy Bypass -File .\start-local.ps1
```

```bash
# macOS / Linux
bash start-local.sh
```

The script creates `.env` with random secrets if it is missing. It then starts the containers, each service in turn, and the app.

### B. From VS Code

You need the **Extension Pack for Java**, **Spring Boot Extension Pack** and **Container Tools** extensions.

1. Create `.env` (see [Settings](#settings)).
2. Open the folder that holds all five repositories.
3. Open `payment-processing-system/docker-compose.yml` and click **Run All Services**, just above `services:`.

   ![docker-compose.yml in VS Code, with the Run links above services and postgres-account](docs/screenshots/vscode-compose.png)

4. In the **Spring Boot Dashboard**, run `account-service`, then `transaction-service`, then `notification-service`. A green dot means it is running.

   ![Spring Boot Dashboard with all three services running](docs/screenshots/vscode-spring.png)

5. Choose **Terminal > Run Task > npm**. Run **npm: install** the first time, then **npm: dev**. If it asks about scanning the task output, choose **Continue without scanning**.

### C. By hand

1. Create `.env` (see [Settings](#settings)).
2. In `payment-processing-system`, run `docker compose up -d --wait`.
3. In four separate terminals, in this order:

```bash
cd payment-processing-account-service
./mvnw spring-boot:run
```

```bash
cd payment-processing-transaction-service
./mvnw spring-boot:run
```

```bash
cd payment-processing-notification-service
./mvnw spring-boot:run
```

```bash
cd payment-processing-frontend
npm ci --legacy-peer-deps
npm run dev
```

On Windows, use `.\mvnw.cmd` instead of `./mvnw`.

## 4. Check that it works

Each of these should answer `"status":"UP"`:

- http://localhost:8081/health (account-service)
- http://localhost:8082/health (transaction-service)
- http://localhost:8083/health (notification-service)

Then open the app at **http://localhost:5173**. You should see the sign-in page:

![darshanPay sign-in page](docs/screenshots/sign-in.png)

## 5. Make a first payment

1. Choose **Open an account** and fill in the form. The opening balance is demo money, so pick any amount.

   ![Account form with an opening balance of ₹8,370](docs/screenshots/open-account.png)

2. In a **private window**, open a second account with a different email. This is the person you'll pay. Leave them signed in on Home.
3. Back in the first window, choose **Send money**. Enter the second person's email and an amount, then choose **Review payment**. Check the name and send it.

   ![Review page before sending ₹770 to Ravi Kumar](docs/screenshots/send-review.png)

4. Look at the second window. The money arrives within a few seconds, without a refresh.

   ![Receiver's Home page with the message: You received ₹770.00](docs/screenshots/money-received.png)

5. Open **http://localhost:8025** to read the emails sent to both people.

   ![MailHog inbox with payment and refund emails](docs/screenshots/emails.png)

To try a refund, open the payment from the receiver's **Activity** page and choose **Refund**.

## Run the tests

With the system running, test it through its real APIs. This creates throwaway accounts and never touches yours.

```bash
# from payment-processing-system
node scripts/e2e-test.mjs
```

It should end with:

```text
33 passed, 0 failed
```

Each service also has its own tests, which need nothing else running:

```bash
# from any of the three service folders
./mvnw test
```

## Stop

Stop the services: close their windows, press Ctrl+C in their terminals, or use the stop button in the Spring Boot Dashboard. Then, in `payment-processing-system`:

```bash
docker compose down
```

Your data is kept for next time. Adding `-v` **deletes all accounts and payments**.

## Ports

| What | Port |
|---|---|
| App | 5173 |
| Account Service | 8081 |
| Transaction Service | 8082 |
| Notification Service | 8083 |
| PostgreSQL `account_db` | 5434 |
| PostgreSQL `transaction_db` | 5435 |
| Redis | 6379 |
| Kafka | 9092 |
| MailHog SMTP | 1025 |
| MailHog inbox | 8025 |

## Settings

Docker Compose and all three services read `payment-processing-system/.env`. The start script creates it for you. To create it yourself, copy `.env.example` to `.env` and fill in the two empty values:

| Variable | What to enter |
|---|---|
| `JWT_SECRET` | A random value of at least 32 characters. It signs login tokens |
| `INTERNAL_API_KEY` | A different random value of at least 32 characters. The services use it to trust each other |
| `ACCOUNT_DB_USERNAME`, `ACCOUNT_DB_PASSWORD` | Already filled in for local use |
| `TRANSACTION_DB_USERNAME`, `TRANSACTION_DB_PASSWORD` | Already filled in for local use |

This command prints a suitable random value. Run it twice:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Never commit `.env`; Git already ignores it. The optional settings are listed in each service's README.

## Upgrading from the earlier version

- Existing databases are migrated on first start and keep their data.
- Everyone must sign in again.
- Older accounts have no password. Set one with the SQL in the account-service README.
- The JWT secret that used to be in `application.yml` is in the Git history, so do not reuse it.
- Zookeeper was removed from Compose. If an old container is still around, run `docker compose up -d --remove-orphans`.

## Troubleshooting

| Problem | Fix |
|---|---|
| Docker Compose fails straight away | Docker Desktop is not running yet. Start it and try again |
| `create .env from .env.example` | `.env` is missing. See [Settings](#settings) |
| `Could not resolve placeholder 'JWT_SECRET'` | `.env` is missing or incomplete in `payment-processing-system` |
| `password authentication failed for user` | The database was created with another password. Put that one in `.env` |
| `container name is already in use` | The containers were created from the account-service folder before. Run `docker compose down` there, without `-v` |
| `Port 8081 was already in use` | An earlier copy of the service is still running. Stop it first |
| The app says "Can't reach darshanPay" | A service is not running. Check the three health pages in step 4 |
| `PAYMENTS_UNAVAILABLE` | Redis is not running |
| A payment stays pending | account-service is not reachable, or `INTERNAL_API_KEY` differs between services. Fix it and the payment finishes by itself |
| No emails | Check http://localhost:8083/health. Emails go out once Kafka is reachable |
