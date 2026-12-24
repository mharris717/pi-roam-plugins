// A message parsed: its headers, its text (plain, or HTML as text), its attachments, and what a hostile one can't do.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileName, oneLine, parseMail } from "../eml.ts";
import { mailIdOf } from "../files.ts";
import { htmlToText } from "../html-text.ts";
import { mailOf } from "./mail-servers.ts";

describe("parseMail", () => {
	it("reads the headers, the text and the attachments", async () => {
		const mail = await parseMail(
			mailOf(
				{
					From: '"Ada Lovelace" <ada@example.com>',
					To: "team@example.com, Bob <bob@example.com>",
					"Reply-To": "other@example.net",
					Subject: "=?utf-8?B?SW52b2ljZSDigqw=?=",
					Date: "Mon, 05 Oct 2026 10:00:00 +0000",
					"Message-ID": "<one@example.com>",
					References: "<zero@example.com>",
					"MIME-Version": "1.0",
					"Content-Type": 'multipart/mixed; boundary="b"',
				},
				[
					"--b",
					"Content-Type: text/plain; charset=utf-8",
					"",
					"Hello,",
					"please pay.",
					"--b",
					"Content-Type: application/pdf",
					'Content-Disposition: attachment; filename="../../etc/invoice.pdf"',
					"Content-Transfer-Encoding: base64",
					"",
					Buffer.from("%PDF-1.4").toString("base64"),
					"--b--",
					"",
				].join("\n"),
			),
		);
		assert.deepEqual(mail.from, { name: "Ada Lovelace", address: "ada@example.com" });
		assert.deepEqual(
			mail.to.map(({ address }) => address),
			["team@example.com", "bob@example.com"],
		);
		assert.equal(mail.replyTo[0]?.address, "other@example.net");
		assert.equal(mail.subject, "Invoice €");
		assert.equal(mail.messageId, "<one@example.com>");
		assert.equal(mail.references, "<zero@example.com>");
		assert.equal(mail.sentAt, Date.UTC(2026, 9, 5, 10));
		assert.equal(mail.text, "Hello,\nplease pay.");
		assert.deepEqual(
			mail.files.map(({ name, mimeType, bytes }) => [name, mimeType, Buffer.from(bytes).toString()]),
			[["invoice.pdf", "application/pdf", "%PDF-1.4"]],
		);
	});

	it("shows an HTML message as text", async () => {
		const mail = await parseMail(
			mailOf(
				{ From: "a@example.com", Subject: "x", "Content-Type": "text/html" },
				'<style>p{}</style><p>Hi <b>you</b></p><script>alert(1)</script><p><a href="https://evil.test/x">bank.example</a></p>',
			),
		);
		assert.doesNotMatch(mail.text, /alert|p\{\}|</);
		assert.match(mail.text, /Hi you/);
		assert.match(mail.text, /bank\.example.*https:\/\/evil\.test\/x/, "a link says where it really goes");
	});

	it("refuses a file that is no message", async () => {
		await assert.rejects(parseMail(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])), /not an email message/);
		await assert.rejects(parseMail(Buffer.alloc(0)), /not an email message/);
	});

	it("gives the same bytes the same id", () => {
		assert.equal(mailIdOf(Buffer.from("a")), mailIdOf(Buffer.from("a")));
		assert.notEqual(mailIdOf(Buffer.from("a")), mailIdOf(Buffer.from("b")));
	});
});

describe("names from a stranger", () => {
	it("makes an attachment's name a plain file name", () => {
		assert.equal(fileName("..\\..\\run.bat", 0), "run.bat");
		assert.equal(fileName("/etc/passwd", 0), "passwd");
		assert.equal(fileName("..", 1), "attachment-2");
		assert.equal(fileName(undefined, 0), "attachment-1");
		assert.equal(fileName("a\u0000b\nc.txt", 0), "a b c.txt");
		assert.equal(fileName(`${"x".repeat(400)}.pdf`, 0).length, 150);
		assert.ok(fileName(`${"x".repeat(400)}.pdf`, 0).endsWith(".pdf"));
	});

	it("keeps a header to one line", () => {
		assert.equal(oneLine("a\r\nBcc: b@example.com", 100), "a Bcc: b@example.com");
		assert.equal(oneLine("invoice\u202efdp.exe", 100), "invoicefdp.exe");
	});
});

describe("htmlToText", () => {
	it("reads broken and hostile markup in time that grows with its size alone", () => {
		const started = performance.now();
		for (const piece of ["<", "<a href=", "<!--", "&", "<script>", "<div>"]) htmlToText(piece.repeat(200_000));
		assert.ok(performance.now() - started < 10_000);
	});
});
