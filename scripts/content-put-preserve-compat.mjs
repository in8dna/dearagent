#!/usr/bin/env node
/**
 * Content-only Worker uploads (PUT .../content or full script PUT with keep_bindings)
 * can clear compatibility_date / compatibility_flags when metadata is omitted.
 * MCP Streamable HTTP needs `streams_enable_constructors` (new ReadableStream()).
 *
 * Use this helper after every content-only deploy of dearagent-* / dearcontacts:
 *   1. Prefer PUT /accounts/.../workers/scripts/:name/content (does not touch metadata).
 *   2. Always call ensureCompatibilityFlags(scriptName) afterward (fail closed).
 *
 * Cloudflare MCP execute() has no imports — paste ensureCompatibilityFlags inline
 * (see also store: internal/ops-board/backups/ensure-compatibility-flags.cf-inline.js).
 */

export const REQUIRED_COMPAT_DATE = '2026-08-22';
export const REQUIRED_COMPAT_FLAGS = ['nodejs_compat', 'streams_enable_constructors'];

/**
 * @param {object} settings GET .../workers/scripts/:name/settings result.result
 * @param {string} [label]
 */
export function assertCompatibilitySettings(settings, label = 'worker') {
	const date = settings?.compatibility_date || '';
	const flags = settings?.compatibility_flags || [];
	const issues = [];
	if (!date) issues.push('compatibility_date empty (content PUT likely wiped it)');
	for (const f of REQUIRED_COMPAT_FLAGS) {
		if (!flags.includes(f)) issues.push(`missing flag ${f}`);
	}
	if (issues.length) {
		throw new Error(`${label}: compatibility guard failed:\n- ${issues.join('\n- ')}\nflags=${JSON.stringify(flags)} date=${JSON.stringify(date)}`);
	}
	return { ok: true, date, flags };
}

/**
 * Cloudflare MCP execute body: re-apply required flags without touching bindings.
 * Call after content-only PUT. Returns after-settings summary.
 *
 * @param {string} scriptName
 * @param {{ request: Function, accountId: string }} cloudflare
 */
export async function ensureCompatibilityFlags(scriptName, { request, accountId }) {
	const before = await request({
		method: 'GET',
		path: `/accounts/${accountId}/workers/scripts/${scriptName}/settings`,
	});
	const beforeFlags = before.result?.compatibility_flags || [];
	const beforeDate = before.result?.compatibility_date || '';
	const flags = Array.from(new Set([...beforeFlags, ...REQUIRED_COMPAT_FLAGS]));
	const date = beforeDate || REQUIRED_COMPAT_DATE;
	const form = new FormData();
	form.append(
		'settings',
		new Blob(
			[
				JSON.stringify({
					compatibility_date: date,
					compatibility_flags: flags,
					annotations: {
						'workers/message': 'Preserve streams_enable_constructors after content PUT',
					},
				}),
			],
			{ type: 'application/json' },
		),
	);
	const patch = await request({
		method: 'PATCH',
		path: `/accounts/${accountId}/workers/scripts/${scriptName}/settings`,
		body: form,
	});
	if (patch.success === false) {
		throw new Error(`${scriptName}: settings PATCH failed: ${JSON.stringify(patch.errors || patch)}`);
	}
	const after = await request({
		method: 'GET',
		path: `/accounts/${accountId}/workers/scripts/${scriptName}/settings`,
	});
	assertCompatibilitySettings(after.result, scriptName);
	const beforeBindings = (before.result?.bindings || []).map((b) => `${b.name}:${b.type}`);
	const afterBindings = (after.result?.bindings || []).map((b) => `${b.name}:${b.type}`);
	if (JSON.stringify(beforeBindings) !== JSON.stringify(afterBindings)) {
		throw new Error(`${scriptName}: bindings changed during compatibility PATCH — abort and inspect`);
	}
	return {
		scriptName,
		date: after.result.compatibility_date,
		flags: after.result.compatibility_flags,
		bindings: afterBindings.length,
	};
}
