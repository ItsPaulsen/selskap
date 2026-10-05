// A Cloudflare Worker that starts the "Fetch roster" workflow every hour, since GitHub's own
// schedule (fetch.yml) only gets round to it every 3 to 7 hours. GitHub runs a started
// workflow at once. fetch.yml keeps its schedule as a fallback; its concurrency setting
// queues a run that comes while another is going.
//
// Set up in Cloudflare (see README, "Hourly fetch"): paste this as the Worker's code, add the
// secret GITHUB_TOKEN (a fine-grained token for this repo only, Actions: read and write) and
// the cron trigger 17 * * * *.

export default {
  async scheduled(event, env) {
    const res = await fetch('https://api.github.com/repos/ItsPaulsen/selskap/actions/workflows/fetch.yml/dispatches', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        // GitHub turns away requests without one
        'User-Agent': 'selskap-hourly-fetch',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    // 204 is GitHub's yes; anything else shows in the Worker's logs (an expired token: 401)
    if (res.status !== 204) throw new Error(`GitHub said ${res.status}: ${await res.text()}`);
  },
};
