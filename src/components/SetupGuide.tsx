export function SetupGuide() {
  return (
    <details className="card guide">
      <summary>
        <strong>Connect real marketplace data (free)</strong>
      </summary>
      <p className="sub" style={{ marginTop: 8 }}>
        Put keys in <span className="code">.env.local</span> (copy <span className="code">.env.example</span>), then
        restart <span className="code">npm run dev</span>. Without keys the app only shows labeled demo data.
      </p>

      <h3 style={{ marginTop: 14 }}>eBay</h3>
      <ol>
        <li>
          Your seller account is not enough. Join the eBay Developers Program (free) at{" "}
          <span className="code">developer.ebay.com</span> with the same eBay login.
        </li>
        <li>
          Create a keyset and use the <strong>Production</strong> one. Copy its App ID into{" "}
          <span className="code">EBAY_CLIENT_ID</span> and its Cert ID into <span className="code">EBAY_CLIENT_SECRET</span>.
        </li>
        <li>
          eBay may make you finish a &ldquo;marketplace account deletion&rdquo; step (or request an exemption) before
          production keys work. Follow whatever the developer portal asks for.
        </li>
        <li>
          Free eBay data covers listings, prices, titles and categories. It does not include sold counts, so
          demand signals are weak. Pair it with the Google Trends link on each result.
        </li>
      </ol>

      <h3 style={{ marginTop: 14 }}>Etsy</h3>
      <ol>
        <li>
          Create an app at <span className="code">etsy.com/developers</span>. Etsy reviews apps by hand, so apply
          early, since approval can take a while.
        </li>
        <li>
          Once approved, copy the keystring into <span className="code">ETSY_KEYSTRING</span> and the shared secret into{" "}
          <span className="code">ETSY_SHARED_SECRET</span>.
        </li>
        <li>
          Etsy may require &ldquo;commercial access&rdquo; for a tool like this, and it has its own rules on how API
          data can be used. Read Etsy&rsquo;s API terms before depending on it.
        </li>
        <li>Etsy gives you the most useful data: seller tags, favorites and view counts.</li>
      </ol>

      <h3 style={{ marginTop: 14 }}>Amazon</h3>
      <p className="sub">
        There is no free route for competitor data. It&rsquo;s planned for a later version through a paid data
        provider.
      </p>
    </details>
  );
}
