# OpenCard

[OpenCard](https://opencardai.com) helps people compare US credit cards and make more of their card benefits.

- Compare cards, including annual fees, rewards, welcome offers, and benefits.
- Get AI card recommendations based on your preferences.
- Track your card benefits with My Cards.

OpenCard supports English (`en`), Traditional Chinese (`zh`), Simplified Chinese (`zh-cn`), and Spanish (`es`).

## Public API and MCP

The public API provides card data and welcome offers as JSON. The MCP server exposes tools for searching and comparing cards, retrieving a card, and finding welcome offers.

- [Developer documentation](https://opencardai.com/en/developers)
- [Public cards API](https://opencardai.com/api/public/cards)
- [Welcome offers API](https://opencardai.com/api/public/welcome-offers)
- [MCP server](https://opencardai.com/api/mcp) (Streamable HTTP); registry name: `io.github.opencard-ai/opencard`

## Local development

Install dependencies and start the development server:

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Use `npm run build` to build the application and `npm run start` to start the production server.
