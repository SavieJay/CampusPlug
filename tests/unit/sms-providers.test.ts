import { describe, expect, it, vi } from "vitest";
import { AfricasTalkingSmsProvider } from "@/server/providers/sms/africastalking";
import { clearMockOutbox, latestMockMessageTo, MockSmsProvider } from "@/server/providers/sms/mock";
import { TermiiSmsProvider } from "@/server/providers/sms/termii";
import { SmsSendError } from "@/server/providers/sms/types";

const msg = { to: "+2348031234567" as const, body: "123456 is your code", channel: "sms" as const, transactional: true, otpCode: "123456" };

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

describe("Termii", () => {
  it("sends transactional SMS over the DND route with digits-only numbers", async () => {
    const fetchImpl = fakeFetch(200, { message_id: "9122821270554876574", message: "Successfully Sent" });
    const p = new TermiiSmsProvider({ apiKey: "key", senderId: "CampusPlug", baseUrl: "https://api.ng.termii.com/", fetchImpl });
    const result = await p.send(msg);
    expect(result).toEqual({ provider: "termii", providerMessageId: "9122821270554876574" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.ng.termii.com/api/sms/send");
    expect(JSON.parse(init.body as string)).toEqual({
      api_key: "key",
      to: "2348031234567",
      from: "CampusPlug",
      sms: "123456 is your code",
      type: "plain",
      channel: "dnd",
    });
  });

  it("sends only the code on the WhatsApp OTP channel", async () => {
    const fetchImpl = fakeFetch(200, { message_id: "1" });
    const p = new TermiiSmsProvider({ apiKey: "key", senderId: "CampusPlug", baseUrl: "https://x.test", fetchImpl });
    await p.send({ ...msg, channel: "whatsapp" });
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.channel).toBe("whatsapp_otp");
    expect(body.sms).toBe("123456");
  });

  it("raises SmsSendError on rejection", async () => {
    const p = new TermiiSmsProvider({ apiKey: "bad", senderId: "X", baseUrl: "https://x.test", fetchImpl: fakeFetch(401, { message: "Invalid API key" }) });
    await expect(p.send(msg)).rejects.toThrow(SmsSendError);
  });
});

describe("Africa's Talking", () => {
  it("posts form data with the apiKey header and accepts status 101", async () => {
    const fetchImpl = fakeFetch(201, {
      SMSMessageData: { Message: "Sent to 1/1", Recipients: [{ statusCode: 101, number: "+2348031234567", status: "Success", messageId: "ATXid_1" }] },
    });
    const p = new AfricasTalkingSmsProvider({ username: "campusplug", apiKey: "atkey", senderId: "CAMPUSPLUG", fetchImpl });
    expect(await p.send(msg)).toEqual({ provider: "africastalking", providerMessageId: "ATXid_1" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.africastalking.com/version1/messaging");
    expect((init.headers as Record<string, string>).apiKey).toBe("atkey");
    const form = new URLSearchParams(init.body as string);
    expect(form.get("username")).toBe("campusplug");
    expect(form.get("to")).toBe("+2348031234567");
    expect(form.get("from")).toBe("CAMPUSPLUG");
  });

  it("uses the sandbox host when configured", async () => {
    const fetchImpl = fakeFetch(201, { SMSMessageData: { Recipients: [{ statusCode: 101, number: "x", status: "Success", messageId: "1" }] } });
    await new AfricasTalkingSmsProvider({ username: "sandbox", apiKey: "k", sandbox: true, fetchImpl }).send(msg);
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe("https://api.sandbox.africastalking.com/version1/messaging");
  });

  it("treats blacklisted or failed recipients as errors and refuses WhatsApp", async () => {
    const fetchImpl = fakeFetch(201, { SMSMessageData: { Recipients: [{ statusCode: 406, number: "x", status: "UserInBlacklist", messageId: "None" }] } });
    const p = new AfricasTalkingSmsProvider({ username: "u", apiKey: "k", fetchImpl });
    await expect(p.send(msg)).rejects.toThrow(/UserInBlacklist/);
    await expect(p.send({ ...msg, channel: "whatsapp" })).rejects.toThrow(SmsSendError);
  });
});

describe("mock provider", () => {
  it("records messages in the outbox", async () => {
    clearMockOutbox();
    await new MockSmsProvider(false).send(msg);
    expect(latestMockMessageTo("+2348031234567")?.otpCode).toBe("123456");
  });
});
