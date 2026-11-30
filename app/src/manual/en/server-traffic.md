---
id: server-traffic
title: Server traffic
section: troubleshoot
order: 30
summary: See the record of requests and responses exchanged with the server, and copy or save it to a file.
since: 1.1.7
keywords: [server traffic, server monitor, requests#카운터, responses#카운터, errors#카운터, path, status code#트래픽-목록, duration#트래픽-목록, 401, 403, copy#내보내기]
screens: [diagnostics/server]
---

# Server traffic

**Diagnostics › Server traffic** shows the record of what this PC exchanged with the store server.
It has two cards: **Traffic counters** on top and **Recent backend traffic** below.

The **Open the server connection test in Connection status** link on the **Traffic counters** card takes you to
[Connection status and the server connection test](manual:diagnostics-status#서버-연결-테스트).

## Counters {#카운터}

The **Traffic counters** card holds four numbers. **Errors** turns red only when it is 1 or more.

| Card | Meaning |
|------|---------|
| **Requests** | Requests sent to the server |
| **Responses** | Responses received from the server |
| **Errors** | How many times it failed |
| **Total** | Total number of records |

**Clear counts** resets just those four numbers to 0. The list below is not cleared.

> [!TIP]
> If the **Errors** number keeps climbing, check **Latest error** on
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
