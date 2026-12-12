/**
 * 资产下发：AI 员工（ai_employees）的创建、认证发布、可见性解析。
 * 可见性：company（全员）/ department（本部门）/ private（仅所有者）。
 * 发布语义：status=certified 且 is_active_release=true，同一 employee_key 仅一个活跃版本。
 */
export function createAssetStore({ query }) {
  async function withTransaction(fn) {
    await query('begin');
    try { const r = await fn(); await query('commit'); return r; }
    catch (e) { try { await query('rollback'); } catch {} throw e; }
  }

  return {
    async createAsset({ employeeKey, version, name, visibility = 'private', status = 'draft', departmentId, ownerId, manifestYaml, manifestJson, acceptMode = 'observe' }) {
      if (!employeeKey || !version || !name) throw new Error('employeeKey/version/name 必填');
      if (!['private', 'department', 'company'].includes(visibility)) throw new Error('visibility 非法');
      const res = await query(
        'insert into ai_employees(employee_key, version, name, visibility, status, accept_mode, owner_id, department_id, manifest_yaml, manifest_json, is_active_release) ' +
        'values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,false) returning id, employee_key, version',
        [employeeKey, version, name, visibility, status, acceptMode, ownerId, departmentId, String(manifestYaml ?? ''), JSON.stringify(manifestJson ?? {})],
      );
      return res.rows[0];
    },

    /** 认证并发布为活跃版本（原子的：清旧活跃 → 置新活跃）。 */
    async publishAsset(id) {
      return withTransaction(async () => {
        const cur = await query('select employee_key from ai_employees where id=$1', [id]);
        if (!cur.rows[0]) throw Object.assign(new Error('资产不存在'), { code: 'ASSET_NOT_FOUND' });
        const key = cur.rows[0].employee_key;
        await query("update ai_employees set is_active_release=false where employee_key=$1 and is_active_release=true", [key]);
        const res = await query("update ai_employees set status='certified', is_active_release=true where id=$1 returning id, employee_key, version, status, is_active_release", [id]);
        return res.rows[0];
      });
    },

    async listAssets({ departmentId = null, activeOnly = false } = {}) {
      const where = []; const args = [];
      if (departmentId) { args.push(departmentId); where.push('department_id=$' + args.length); }
      if (activeOnly) where.push('is_active_release=true');
      const res = await query(
        'select id, employee_key, version, name, visibility, status, accept_mode, owner_id, department_id, is_active_release, created_at ' +
        'from ai_employees ' + (where.length ? 'where ' + where.join(' and ') + ' ' : '') + 'order by created_at desc', args);
      return res.rows;
    },

    /** 某账号可见的活跃资产（用于下发）。 */
    async visibleAssets(accountId) {
      const acc = await query('select id, department_id from accounts where id=$1', [accountId]);
      const a = acc.rows[0];
      if (!a) throw Object.assign(new Error('账号不存在'), { code: 'ACCOUNT_NOT_FOUND' });
      const res = await query(
        "select id, employee_key, version, name, visibility, department_id, manifest_yaml, manifest_json " +
        "from ai_employees where is_active_release=true and status='certified' and (" +
        "visibility='company' or (visibility='department' and department_id=$1) or (visibility='private' and owner_id=$2)) " +
        "order by employee_key", [a.department_id, a.id]);
      return res.rows.map((r) => ({ ...r, version: String(r.version) }));
    },
  };
}
