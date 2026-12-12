/**
 * 托管策略存储与有效策略解析（AGENTS.md §3：公司强制(locked_fields) > 部门默认 > 员工本地偏好）。
 *
 * managed_policies 行：scope_type ∈ {company, department}，policy_json (jsonb)，locked_fields (text[])，
 * is_published/published_at。有效策略 = 取公司最新已发布 + 该员工部门最新已发布，按优先级合并；
 * locked_fields 支持点路径（如 'ui.theme'），声明锁的层级在该键上压过更低层级。
 */

/** 深合并：普通对象递归，数组/标量直接覆盖。 */
export function deepMerge(target, source) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return source;
  const out = (target && typeof target === 'object' && !Array.isArray(target)) ? { ...target } : {};
  for (const [k, v] of Object.entries(source)) {
    out[k] = (v && typeof v === 'object' && !Array.isArray(v)) ? deepMerge(out[k], v) : v;
  }
  return out;
}

export function getPath(obj, path) {
  return String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
export function setPath(obj, path, value) {
  const keys = String(path).split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    if (o[keys[i]] == null || typeof o[keys[i]] !== 'object') o[keys[i]] = {};
    o = o[keys[i]];
  }
  o[keys[keys.length - 1]] = value;
  return obj;
}

export function createPolicyStore({ query }) {
  async function latestPublished(scope, departmentId) {
    const res = await query(
      'select id, version, scope_type, department_id, policy_json, locked_fields, published_at ' +
      'from managed_policies where scope_type=$1 and is_published=true ' +
      (departmentId ? 'and department_id=$2 ' : 'and department_id is null ') +
      'order by version desc limit 1',
      departmentId ? [scope, departmentId] : [scope],
    );
    return res.rows[0] || null;
  }

  return {
    /** 新建策略；publish=true 立即发布并记录发布者。 */
    async createPolicy({ scope, departmentId = null, policy, lockedFields = [], publish = false, publishedBy = null, now = () => new Date() }) {
      if (scope !== 'company' && scope !== 'department') throw new Error('scope 必须是 company 或 department');
      if (scope === 'department' && !departmentId) throw new Error('department 作用域必须给 departmentId');
      if (scope === 'company' && departmentId) throw new Error('company 作用域不应有 departmentId');
      if (policy == null || typeof policy !== 'object' || Array.isArray(policy)) throw new Error('policy 必须是 JSON 对象');
      const locked = Array.isArray(lockedFields) ? lockedFields.map(String) : [];
      const res = await query(
        'insert into managed_policies(scope_type, department_id, policy_json, locked_fields, is_published, published_by, published_at) ' +
        'values($1,$2,$3::jsonb,$4,$5,$6,$7) returning id, version',
        [scope, scope === 'department' ? departmentId : null, JSON.stringify(policy), locked, !!publish, publish ? publishedBy : null, publish ? now() : null],
      );
      return { id: res.rows[0].id, version: Number(res.rows[0].version) };
    },

    async listPolicies({ scope = null, departmentId = null } = {}) {
      const where = []; const args = [];
      if (scope) { args.push(scope); where.push('scope_type=$' + args.length); }
      if (departmentId) { args.push(departmentId); where.push('department_id=$' + args.length); }
      const res = await query(
        'select id, version, scope_type, department_id, policy_json, locked_fields, is_published, published_at ' +
        'from managed_policies ' + (where.length ? 'where ' + where.join(' and ') + ' ' : '') + 'order by version desc',
        args,
      );
      return res.rows.map((r) => ({ ...r, version: Number(r.version) }));
    },

    async getAccount(accountId) {
      const res = await query('select id, email, name, department_id, role from accounts where id=$1', [accountId]);
      return res.rows[0] || null;
    },

    /**
     * 解析某账号的有效策略。
     * @returns {{ policy:object, lockedFields:{company:string[],department:string[]}, versions:{company:number|null,department:number|null}, sources:string[] }}
     */
    async resolveEffective(accountId, userPrefs = {}) {
      const account = await this.getAccount(accountId);
      if (!account) throw Object.assign(new Error('账号不存在'), { code: 'ACCOUNT_NOT_FOUND' });
      const company = await latestPublished('company', null);
      const dept = account.department_id ? await latestPublished('department', account.department_id) : null;

      // 合并优先级：员工偏好 < 公司默认 < 部门默认；公司 locked_fields 最终强制回填（最高）。
      // 即：公司「未锁定」字段作为默认，可被部门覆盖；公司「锁定」字段任何人不可覆盖。
      let merged = deepMerge({}, userPrefs || {});
      const sources = [];
      if (company) { merged = deepMerge(merged, company.policy_json || {}); sources.push('company'); }
      if (dept) { merged = deepMerge(merged, dept.policy_json || {}); sources.push('department'); }

      // 强制锁定：先部门锁（相对用户），再公司锁（最高，压过一切）
      for (const layer of [
        { fields: dept?.locked_fields || [], policy: dept?.policy_json || {} },
        { fields: company?.locked_fields || [], policy: company?.policy_json || {} },
      ]) {
        for (const path of layer.fields) {
          const v = getPath(layer.policy, path);
          if (v !== undefined) setPath(merged, path, v);
        }
      }

      return {
        policy: merged,
        lockedFields: { company: company?.locked_fields || [], department: dept?.locked_fields || [] },
        versions: { company: company ? Number(company.version) : null, department: dept ? Number(dept.version) : null },
        sources,
      };
    },
  };
}
