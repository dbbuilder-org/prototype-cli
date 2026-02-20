import ora from 'ora';
import pc from 'picocolors';

const CF_API = 'https://api.cloudflare.com/client/v4';

/**
 * Look up the Zone ID for a domain via the Cloudflare API.
 */
export async function lookupZoneId(domain, apiToken) {
  const res = await fetch(`${CF_API}/zones?name=${domain}`, {
    headers: { Authorization: `Bearer ${apiToken}` },
  });
  const data = await res.json();
  if (!data.success || !data.result?.length) {
    throw new Error(`Could not find Cloudflare zone for ${domain}`);
  }
  return data.result[0].id;
}

/**
 * Create or update a CNAME record pointing subdomain -> cname.vercel-dns.com
 */
export async function upsertCname(subdomain, domain, zoneId, apiToken) {
  const fqdn = `${subdomain}.${domain}`;
  const spinner = ora(`Setting DNS: ${pc.cyan(fqdn)} -> cname.vercel-dns.com`).start();

  try {
    // Check if record already exists
    const listRes = await fetch(
      `${CF_API}/zones/${zoneId}/dns_records?type=CNAME&name=${fqdn}`,
      { headers: { Authorization: `Bearer ${apiToken}` } }
    );
    const listData = await listRes.json();

    const record = {
      type: 'CNAME',
      name: subdomain,
      content: 'cname.vercel-dns.com',
      proxied: false,
      ttl: 1, // auto
    };

    if (listData.result?.length > 0) {
      // Update existing record
      const recordId = listData.result[0].id;
      const updateRes = await fetch(
        `${CF_API}/zones/${zoneId}/dns_records/${recordId}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(record),
        }
      );
      const updateData = await updateRes.json();
      if (!updateData.success) {
        throw new Error(JSON.stringify(updateData.errors));
      }
      spinner.succeed(`DNS updated: ${pc.cyan(fqdn)} -> cname.vercel-dns.com`);
    } else {
      // Create new record
      const createRes = await fetch(`${CF_API}/zones/${zoneId}/dns_records`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(record),
      });
      const createData = await createRes.json();
      if (!createData.success) {
        throw new Error(JSON.stringify(createData.errors));
      }
      spinner.succeed(`DNS created: ${pc.cyan(fqdn)} -> cname.vercel-dns.com`);
    }
  } catch (err) {
    spinner.fail(`DNS setup failed: ${err.message}`);
    throw err;
  }
}
