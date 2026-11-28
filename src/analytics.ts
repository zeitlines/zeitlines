// Product analytics through OpenPanel. Off unless the build says otherwise:
// `VITE_OPENPANEL_CLIENT_ID` names the project, `VITE_OPENPANEL_URL` the
// collector, and `VITE_OPENPANEL_HOSTS` the hostnames that may report at all.
// With any of them unset nothing loads and every call below is a no-op, which is
// what an instance that never opted in deserves — and what keeps a local
// checkout that copies a production env file from phoning a collector with
// every reload. The collector enforces the same line a second time (it rejects
// events from domains the project does not list), so a misconfiguration fails
// closed on both ends.
//
// Fire-and-forget by design: analytics must never affect what the app does. The
// SDK loads as its own async chunk rather than from the entry bundle, so an
// instance without analytics never downloads it, and the network request only
// happens after the visitor is known (below), never during boot.

const clientId = import.meta.env.VITE_OPENPANEL_CLIENT_ID as string | undefined;
const apiUrl = import.meta.env.VITE_OPENPANEL_URL as string | undefined;
// Exact hostnames, not suffixes: `zeitlines.dev` in the list does not let
// `not-zeitlines.dev` report, and an operator naming their production host is
// naming exactly that host.
const allowedHosts = (import.meta.env.VITE_OPENPANEL_HOSTS as string | undefined)
  ?.split(',')
  .map((h) => h.trim())
  .filter(Boolean);

const isProductionHost =
  typeof window !== 'undefined' &&
  !!clientId &&
  !!apiUrl &&
  !!allowedHosts?.includes(window.location.hostname);

type OpenPanelClient = {
  screenView: () => void;
  identify: (profile: { profileId: string; email?: string; firstName?: string }) => void;
  track: (name: string, properties?: Record<string, unknown>) => void;
  clear: () => void;
};

let client: OpenPanelClient | null = null;
let loading = false;

/**
 * Start analytics for this page load, if this build and host opted in.
 *
 * One `screen_view` per load, sent here rather than through the SDK's own
 * screen-view tracking: that hooks `history.replaceState` (the SDK patches it to
 * emit navigation events), and this app rewrites the hash through `replaceState`
 * on every selection and window change (see `syncUrl` in `state.ts`) — the
 * SDK's listener would turn a browse into a stream of screen views. Off, the
 * same line stays what it is elsewhere: one event per visit, the load.
 *
 * The visitor, when the gate named them, is identified so sessions join into a
 * person. The e-mail is the profile id because it is the one stable handle this
 * deploy has — there is no user table behind the auth gate, only the address
 * Google proved.
 */
export function startAnalytics(user: { email?: string; name?: string } | null): void {
  if (!isProductionHost) return;
  if (loading || client) return;
  loading = true;
  import('@openpanel/web')
    .then(({ OpenPanel }) => {
      client = new OpenPanel({
        clientId: clientId!,
        apiUrl: apiUrl!,
        // The churn above is why this is false and the load-time call below is
        // not. Outgoing links and tracked attributes stay off because neither
        // is an event anybody asked for; a deliberate list beats an automatic
        // one nobody reads.
        trackScreenViews: false,
        trackOutgoingLinks: false,
        trackAttributes: false,
      }) as unknown as OpenPanelClient;
      if (user?.email) {
        client.identify({
          profileId: user.email,
          email: user.email,
          ...(user.name ? { firstName: user.name } : {}),
        });
      }
      client.screenView();
    })
    .catch(() => {
      // Intentionally silent, and not retried: a collector that cannot be
      // reached is not the visitor's problem, and a later load tries again on
      // its own.
      loading = false;
    });
}

/**
 * A deliberate product event. No-op until `startAnalytics` has a client, which
 * is every call site's contract: analytics never gates a feature.
 */
export function trackEvent(name: string, properties?: Record<string, unknown>): void {
  try {
    client?.track(name, properties);
  } catch {
    // Intentionally silent — analytics must never affect product behaviour.
  }
}
