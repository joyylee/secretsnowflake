// Which profile belongs to whom, with no browser or Firebase code, so test/profiles.test.mjs can check it directly.

export const PROFILE_ID = /^[A-Za-z0-9]{1,40}$/;
export const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const newestFirst = (a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0);

// Members cannot write the participants doc, so a profile made after the organizer saved the list is not linked
// there; it is found by name instead (newest first), skipping the profiles in taken.
export function profileNamed(profiles, name, taken) {
  return profiles.filter((p) => !taken.has(p.id) && PROFILE_ID.test(p.id) && sameName(p.name, name)).sort(newestFirst)[0];
}

// Participant id -> profile id, strongest first: the organizer's hand link (meta/links; 'none' = no profile), the
// person's own id (ownProfileId), the list's link (participants.profiles), their tagged profiles (newest first), then
// a name match. autoOrName() is that order without the hand link (the organizer's "Auto").
// - owner(): a profile under someone's own id, or tagged with their participant id, is theirs whatever else they
//   have. Nobody else gets it by any link, so a hand link to it counts as no link (stale()). Only that person makes
//   such a profile, so nobody else's save or delete can change what a hand link gives.
// - A hand link takes a list link or a name match from whoever had it (a list link may be a name match saved with the
//   list); they fall through to their next source.
// - Each profile goes to at most one person: two hand links (or list links) to one profile give it to the first person
//   in list order, and a name match skips profiles that someone else has by any link.
export function profileSources(profiles, list, links, ownProfileId) {
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const exists = (id) => typeof id === 'string' && byId.has(id);
  const pids = Object.keys(list.people);
  const listed = new Set(pids);
  const ownIds = new Map(pids.map((pid) => [ownProfileId(pid), pid]).filter(([id]) => exists(id)));
  const owner = (id) => {
    if (ownIds.has(id)) return ownIds.get(id);
    const tag = byId.get(id)?.participant;
    return listed.has(tag) ? tag : undefined;
  };
  const usable = (pid, id) => exists(id) && [undefined, pid].includes(owner(id));
  const firstClaims = (linkOf) => {
    const claims = new Map();
    for (const pid of pids) {
      const id = linkOf[pid];
      if (usable(pid, id) && !claims.has(id)) claims.set(id, pid);
    }
    return claims;
  };
  const handOwners = firstClaims(links);
  const listOwners = firstClaims(list.profiles ?? {});
  const stale = (pid) => exists(links[pid]) && !usable(pid, links[pid]);
  const hand = (pid) => (links[pid] === 'none' ? null : [links[pid]].find((id) => handOwners.get(id) === pid));
  const notHandTaken = (pid, id) => [undefined, pid].includes(handOwners.get(id));
  const tagged = (pid) => profiles.filter((p) => owner(p.id) === pid && p.id !== ownProfileId(pid)).sort(newestFirst)
    .map((p) => p.id);
  const auto = (pid) => [
    ...[ownProfileId(pid)].filter(exists),
    ...[list.profiles?.[pid]].filter((id) => listOwners.get(id) === pid),
    ...tagged(pid),
  ].find((id) => notHandTaken(pid, id));
  const named = new Map();
  for (const pid of pids) {
    if (auto(pid)) continue;
    const taken = new Set(profiles.filter((p) => owner(p.id) !== undefined || !notHandTaken(pid, p.id)
      || ![undefined, pid].includes(listOwners.get(p.id))).map((p) => p.id));
    named.forEach((id) => taken.add(id));
    const id = profileNamed(profiles, list.people[pid], taken)?.id;
    if (id) named.set(pid, id);
  }
  const autoOrName = (pid) => auto(pid) ?? named.get(pid);
  const resolve = (pid) => {
    const h = hand(pid);
    return h === undefined ? autoOrName(pid) : h ?? undefined;
  };
  return { resolve, auto, autoOrName, owner, stale, hand };
}
