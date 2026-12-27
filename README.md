# Business call lead agent

A small inbound phone and CRM MVP. Twilio answers calls, asks the configured questions using speech input, and saves each completed lead to `data/leads.jsonl`. Open `http://localhost:3004/` for the CRM dashboard. Voicemails are saved as a Twilio recording URL.

## Run locally

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set your business name, greeting, and desired fields. `LEAD_FIELDS` is a comma-separated list; examples: `name,request,email` or `name,service,callback_time`.
4. Run `npm start`. The CRM dashboard is `http://localhost:3004/`.
5. Expose port 3004 through an HTTPS tunnel such as ngrok. Keep the tunnel process running while you test.
6. In Twilio Console, buy or select a voice-enabled number and set its incoming call webhook to `https://YOUR-TUNNEL/voice` with HTTP POST. Twilio sends incoming call requests to the configured webhook and uses the returned TwiML instructions.
7. Call the number, answer the prompts, then open `/` to review the lead and update its follow-up status or notes.

## Before a real customer launch

- Set `TWILIO_AUTH_TOKEN` in `.env` so webhook signatures are checked. Restart after changing environment values.
- The built-in CRM stores data locally in JSONL. For team use, replace this with a database, add sign-in/access control, and define who follows up and how quickly.
- Add your business-specific qualification questions and test noisy audio, silence, corrections, and unusual answers.
- Set an appropriate caller disclosure and check call recording, privacy, and consent rules for the places you operate. This starter does not record ordinary calls; voicemail may be recorded.
- Configure a human transfer/escalation route and monitor failed calls before using the number publicly.

This is a practical MVP, not a fully open-ended AI receptionist: it asks the configured questions in sequence and captures speech through Twilio. The call greeting and fields can be customized immediately. The built-in CRM provides lead search, status filters, and follow-up notes.
