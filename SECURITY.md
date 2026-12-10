# Security Policy

## Scope
Etsy Seller Tools runs locally on your computer. It holds marketplace credentials in `.env.local` and Etsy OAuth tokens in `data/etsy-auth.json`, both git-ignored. Its API routes accept state-changing requests only from the app's own page.

## Supported versions
Only the latest release gets fixes.

## Reporting a vulnerability
- Use **Report a vulnerability** on the repository's [Security tab](https://github.com/Muneeb912-cmd/etsy-seller-tools/security). Don't describe the issue in a public issue.
- If that button isn't available, open an issue that only asks for a private contact channel.

## If you leaked a key
Revoke or rotate it at the marketplace first (eBay Developers Program, Etsy developer app, Shopify Dev Dashboard or admin), then remove it from history. Deleting a commit does not un-leak a key.

Never post real keys, tokens or shop data in issues or pull requests.
