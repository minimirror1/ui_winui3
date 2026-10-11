---
id: server-traffic
title: Server traffic
section: troubleshoot
order: 30
summary: See the record of requests and responses exchanged with the server, and copy or save it to a file.
keywords: [server traffic, server monitor, request#카운터, response#카운터, error#카운터, path, status code#트래픽-목록, duration#트래픽-목록, 401, 403, copy#내보내기]
screens: [diagnostics/server]
---

# Server traffic

**Diagnostics › Server traffic** shows the record of what this PC exchanged with the store server.
The screen heading is **Server Monitor**.

> [!SINCE 1.1.7]
> The server traffic indicators and the monitor screen exist from 1.1.7.

The **Open server connection test (Connection status)** link at the top takes you to
[Connection status and the server connection test](manual:diagnostics-status#서버-연결-테스트).

## Counters {#카운터}

Four number cards.

| Card | Meaning |
|------|---------|
| **Request** | Requests sent to the server |
| **Response** | Responses received from the server |
| **Error** | How many times it failed |
| **Total** | Total number of records |

**Clear counts** resets just those four numbers to 0. The list below is not cleared.

> [!TIP]
> If the **Error** number keeps climbing, check **Latest error** on
> [Connection status](manual:diagnostics-status#서버) first.

## Traffic list {#트래픽-목록}

Rows stack up one at a time in the table under **Recent backend traffic**.

| Column | Meaning |
|--------|---------|
| **Time** | When it was recorded |
| **Phase** | Whether it is a request or a response, and so on |
| **Method** | The HTTP method, such as `GET` or `POST` |
| **Path** | The API path on the server |
| **Status** | The HTTP status code |
| **Duration** | How long the response took |
| **Message** | Extra detail such as the error text |

With no records it reads **No backend traffic recorded yet.**

## Export {#내보내기}

- **Copy all** — puts the whole list on the clipboard.
- **Copy selected** — only the rows you picked. Disabled when nothing is picked.
- **Save** — saves as a `.tsv` file. It opens straight in Excel.

> [!TIP]
> A **Status** of `401` or `403` means an authentication problem.
> See the [Troubleshooting FAQ](manual:faq#서버-연결-실패).
