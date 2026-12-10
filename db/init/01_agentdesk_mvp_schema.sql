-- =============================================================================
-- 企业工作 Agent 平台（AgentDesk Enterprise）MVP 阶段 PostgreSQL 核心建表 SQL
-- 适用版本：PostgreSQL 15 / 16 / 19（已在 19 实测）
-- 架构形态：内网私有化控制面（Docker/Tomcat） + Windows Electron 本地执行面
-- 核心模块：
--   1. 组织与身份底座 (departments, accounts)
--   2. 资产与版本治理 (mcp_tools, skills, ai_employees, asset_reviews)
--   3. 任务、授权与双端审批 (mandates, tasks, approvals)
--   4. 三层托管策略与设备在场 (managed_policies, client_devices)
--   5. 内网 OTA 灰度发包 (ota_releases)
--   6. 全员通知与已读回执 (broadcast_notifications, notification_receipts)
--   7. 客户端脱敏 Bug 上报 (bug_reports)
--   8. 不可变事件日志与评测沉淀 (session_events + only-append 触发器, eval_samples)
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION trigger_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. 组织与身份底座
CREATE TABLE departments (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_id           UUID REFERENCES departments(id) ON DELETE SET NULL,
    code                VARCHAR(64) NOT NULL UNIQUE,
    name                VARCHAR(128) NOT NULL,
    monthly_budget_cny  NUMERIC(12, 2) NOT NULL DEFAULT 5000.00,
    litellm_team_id     VARCHAR(128),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE accounts (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sso_sub             VARCHAR(128) NOT NULL UNIQUE,
    employee_no         VARCHAR(64) UNIQUE,
    name                VARCHAR(128) NOT NULL,
    email               VARCHAR(255) NOT NULL UNIQUE,
    teams_user_id       VARCHAR(128),
    password_hash       VARCHAR(255),          -- scrypt 本地账号（POC）；启用 OIDC 后可为空
    department_id       UUID NOT NULL REFERENCES departments(id),
    -- 员工自选（或管理员代设）的审批人；为空时回退部门管理员/平台管理员
    approver_id         UUID REFERENCES accounts(id),
    role                VARCHAR(32) NOT NULL DEFAULT 'employee'
                        CHECK (role IN ('employee', 'dept_admin', 'platform_admin')),
    status              VARCHAR(16) NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'disabled')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_accounts_dept ON accounts(department_id);
CREATE INDEX idx_accounts_teams ON accounts(teams_user_id) WHERE teams_user_id IS NOT NULL;

CREATE TRIGGER trg_departments_updated_at BEFORE UPDATE ON departments
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();
CREATE TRIGGER trg_accounts_updated_at BEFORE UPDATE ON accounts
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- 2. 资产与版本治理
CREATE TABLE mcp_tools (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tool_key            VARCHAR(128) NOT NULL UNIQUE,
    name                VARCHAR(128) NOT NULL,
    description         TEXT,
    transport_type      VARCHAR(24) NOT NULL CHECK (transport_type IN ('cloud_http', 'local_stdio')),
    endpoint_or_cmd     TEXT NOT NULL,
    auth_mode           VARCHAR(24) NOT NULL DEFAULT 'obo'
                        CHECK (auth_mode IN ('obo', 'service_account', 'none')),
    risk_level          VARCHAR(16) NOT NULL DEFAULT 'low'
                        CHECK (risk_level IN ('low', 'medium', 'high')),
    input_schema        JSONB NOT NULL DEFAULT '{}'::jsonb,
    timeout_ms          INT NOT NULL DEFAULT 30000,
    budget_weight       NUMERIC(6, 2) NOT NULL DEFAULT 1.00,
    status              VARCHAR(16) NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'deprecated', 'disabled')),
    owner_id            UUID NOT NULL REFERENCES accounts(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE skills (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    skill_key               VARCHAR(128) NOT NULL,
    version                 VARCHAR(32) NOT NULL,
    name                    VARCHAR(128) NOT NULL,
    visibility              VARCHAR(16) NOT NULL DEFAULT 'private'
                            CHECK (visibility IN ('private', 'department', 'company')),
    status                  VARCHAR(16) NOT NULL DEFAULT 'draft'
                            CHECK (status IN ('draft', 'reviewing', 'certified', 'retired')),
    owner_id                UUID NOT NULL REFERENCES accounts(id),
    department_id           UUID NOT NULL REFERENCES departments(id),
    manifest_frontmatter    JSONB NOT NULL DEFAULT '{}'::jsonb,
    package_object_key      TEXT NOT NULL,
    package_sha512          CHAR(128) NOT NULL,
    required_mcp_keys       TEXT[] NOT NULL DEFAULT '{}',
    risk_level              VARCHAR(16) NOT NULL DEFAULT 'low'
                            CHECK (risk_level IN ('low', 'medium', 'high')),
    security_scan_status    VARCHAR(16) NOT NULL DEFAULT 'pending'
                            CHECK (security_scan_status IN ('pending', 'passed', 'failed')),
    security_scan_report    JSONB NOT NULL DEFAULT '{}'::jsonb,
    source_license          VARCHAR(64),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (skill_key, version)
);

CREATE INDEX idx_skills_visibility_status ON skills(visibility, status);
CREATE INDEX idx_skills_dept ON skills(department_id);

CREATE TABLE ai_employees (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_key        VARCHAR(128) NOT NULL,
    version             VARCHAR(32) NOT NULL,
    name                VARCHAR(128) NOT NULL,
    visibility          VARCHAR(16) NOT NULL DEFAULT 'private'
                        CHECK (visibility IN ('private', 'department', 'company')),
    status              VARCHAR(16) NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft', 'reviewing', 'certified', 'retired')),
    accept_mode         VARCHAR(16) NOT NULL DEFAULT 'observe'
                        CHECK (accept_mode IN ('off', 'observe', 'auto')),
    owner_id            UUID NOT NULL REFERENCES accounts(id),
    department_id       UUID NOT NULL REFERENCES departments(id),
    manifest_yaml       TEXT NOT NULL,
    manifest_json       JSONB NOT NULL,
    golden_dataset_id   VARCHAR(64),
    is_active_release   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (employee_key, version)
);

CREATE UNIQUE INDEX uidx_ai_employees_active_release
    ON ai_employees(employee_key) WHERE is_active_release = TRUE;
CREATE INDEX idx_ai_employees_manifest_gin ON ai_employees USING GIN (manifest_json);
CREATE INDEX idx_ai_employees_vis_status ON ai_employees(visibility, status);

CREATE TABLE asset_reviews (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asset_type          VARCHAR(24) NOT NULL CHECK (asset_type IN ('ai_employee', 'skill', 'mcp_tool')),
    asset_id            UUID NOT NULL,
    target_visibility   VARCHAR(16) NOT NULL CHECK (target_visibility IN ('department', 'company')),
    submitter_id        UUID NOT NULL REFERENCES accounts(id),
    reviewer_id         UUID REFERENCES accounts(id),
    status              VARCHAR(16) NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'approved', 'rejected')),
    eval_pass_rate      NUMERIC(5, 2),
    review_comment      TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at          TIMESTAMPTZ
);

CREATE INDEX idx_asset_reviews_status ON asset_reviews(status, created_at DESC);

CREATE TRIGGER trg_mcp_tools_updated_at BEFORE UPDATE ON mcp_tools
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- 3. 任务、授权边界与双端审批
CREATE TABLE mandates (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    policy_version      BIGINT NOT NULL,
    ai_employee_id      UUID NOT NULL REFERENCES ai_employees(id),
    initiator_id        UUID NOT NULL REFERENCES accounts(id),
    department_id       UUID NOT NULL REFERENCES departments(id),
    auth_mode           VARCHAR(24) NOT NULL CHECK (auth_mode IN ('obo', 'service_account')),
    scope_json          JSONB NOT NULL,
    signature           CHAR(64) NOT NULL,
    status              VARCHAR(16) NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'revoked', 'expired')),
    revoked_by          UUID REFERENCES accounts(id),
    revoked_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE tasks (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mandate_id          UUID NOT NULL REFERENCES mandates(id),
    ai_employee_id      UUID NOT NULL REFERENCES ai_employees(id),
    initiator_id        UUID NOT NULL REFERENCES accounts(id),
    department_id       UUID NOT NULL REFERENCES departments(id),
    trigger_type        VARCHAR(24) NOT NULL
                        CHECK (trigger_type IN ('desktop_chat', 'teams_mention', 'schedule', 'event')),
    status              VARCHAR(32) NOT NULL DEFAULT 'CREATED'
                        CHECK (status IN (
                            'CREATED', 'RUNNING', 'SUSPENDED_WAITING_APPROVAL',
                            'SUSPENDED_WAITING_INPUT',
                            'RESUMING', 'COMPLETED', 'FAILED', 'REJECTED', 'CANCELLED'
                        )),
    client_device_id    UUID,
    input_json          JSONB NOT NULL DEFAULT '{}'::jsonb,
    suspend_checkpoint  JSONB,
    deliverables_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_tokens        INT NOT NULL DEFAULT 0,
    total_cost_cny      NUMERIC(10, 4) NOT NULL DEFAULT 0.0000,
    started_at          TIMESTAMPTZ,
    completed_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tasks_initiator_status ON tasks(initiator_id, status, created_at DESC);
CREATE INDEX idx_tasks_dept_created ON tasks(department_id, created_at DESC);

CREATE TABLE approvals (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id             UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    mandate_id          UUID NOT NULL REFERENCES mandates(id),
    requester_id        UUID NOT NULL REFERENCES accounts(id),
    approver_id         UUID NOT NULL REFERENCES accounts(id),
    action_name         VARCHAR(128) NOT NULL,
    action_payload      JSONB NOT NULL DEFAULT '{}'::jsonb,
    risk_level          VARCHAR(16) NOT NULL DEFAULT 'high'
                        CHECK (risk_level IN ('medium', 'high')),
    status              VARCHAR(16) NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED')),
    version             INT NOT NULL DEFAULT 1,
    decided_channel     VARCHAR(16) CHECK (decided_channel IN ('desktop', 'teams', 'admin_web')),
    decided_by          UUID REFERENCES accounts(id),
    decision_comment    TEXT,
    teams_message_id    VARCHAR(128),
    expires_at          TIMESTAMPTZ NOT NULL,
    decided_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_approvals_approver_pending
    ON approvals(approver_id, created_at DESC) WHERE status = 'PENDING';
CREATE INDEX idx_approvals_task ON approvals(task_id);

CREATE TRIGGER trg_tasks_updated_at BEFORE UPDATE ON tasks
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- 4. 三层托管策略与客户端在场状态
CREATE TABLE managed_policies (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version             BIGSERIAL UNIQUE NOT NULL,
    scope_type          VARCHAR(16) NOT NULL CHECK (scope_type IN ('company', 'department')),
    department_id       UUID REFERENCES departments(id),
    policy_json         JSONB NOT NULL,
    locked_fields       TEXT[] NOT NULL DEFAULT '{}',
    is_published        BOOLEAN NOT NULL DEFAULT FALSE,
    published_by        UUID REFERENCES accounts(id),
    published_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (scope_type = 'company' AND department_id IS NULL) OR
        (scope_type = 'department' AND department_id IS NOT NULL)
    )
);

CREATE INDEX idx_managed_policies_active ON managed_policies(scope_type, department_id, version DESC)
    WHERE is_published = TRUE;

CREATE TABLE client_devices (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    device_fingerprint      VARCHAR(128) NOT NULL UNIQUE,
    account_id              UUID NOT NULL REFERENCES accounts(id),
    hostname                VARCHAR(128),
    os_version              VARCHAR(64),
    app_version             VARCHAR(32) NOT NULL,
    applied_policy_version  BIGINT NOT NULL DEFAULT 0,
    presence_status         VARCHAR(16) NOT NULL DEFAULT 'offline'
                            CHECK (presence_status IN ('active', 'idle', 'offline')),
    last_heartbeat_at       TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_client_devices_account ON client_devices(account_id);
CREATE INDEX idx_client_devices_app_ver ON client_devices(app_version);

CREATE TRIGGER trg_client_devices_updated_at BEFORE UPDATE ON client_devices
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- 5. 内网 OTA 版本管理与灰度发布
CREATE TABLE ota_releases (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version                 VARCHAR(32) NOT NULL UNIQUE,
    platform                VARCHAR(32) NOT NULL DEFAULT 'win32-x64',
    channel                 VARCHAR(16) NOT NULL DEFAULT 'stable'
                            CHECK (channel IN ('stable', 'beta')),
    release_notes           TEXT NOT NULL,
    installer_object_key    TEXT NOT NULL,
    blockmap_object_key     TEXT NOT NULL,
    latest_yml_object_key   TEXT NOT NULL,
    sha512                  CHAR(128) NOT NULL,
    file_size_bytes         BIGINT NOT NULL,
    is_force_update         BOOLEAN NOT NULL DEFAULT FALSE,
    rollout_percentage      INT NOT NULL DEFAULT 0 CHECK (rollout_percentage BETWEEN 0 AND 100),
    rollout_dept_ids        UUID[] NOT NULL DEFAULT '{}',
    status                  VARCHAR(16) NOT NULL DEFAULT 'draft'
                            CHECK (status IN ('draft', 'rolling_out', 'published', 'rolled_back')),
    published_by            UUID REFERENCES accounts(id),
    published_at            TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ota_releases_status ON ota_releases(status, created_at DESC);

CREATE TRIGGER trg_ota_releases_updated_at BEFORE UPDATE ON ota_releases
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- 6. 全员通知中心与已读回执
CREATE TABLE broadcast_notifications (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title               VARCHAR(200) NOT NULL,
    content             TEXT NOT NULL,
    display_type        VARCHAR(16) NOT NULL DEFAULT 'banner'
                        CHECK (display_type IN ('banner', 'modal', 'tray')),
    severity            VARCHAR(16) NOT NULL DEFAULT 'info'
                        CHECK (severity IN ('info', 'warning', 'critical')),
    target_scope        VARCHAR(16) NOT NULL DEFAULT 'all'
                        CHECK (target_scope IN ('all', 'departments')),
    target_dept_ids     UUID[] NOT NULL DEFAULT '{}',
    status              VARCHAR(16) NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'recalled', 'expired')),
    created_by          UUID NOT NULL REFERENCES accounts(id),
    published_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    recalled_at         TIMESTAMPTZ,
    expires_at          TIMESTAMPTZ
);

CREATE TABLE notification_receipts (
    notification_id     UUID NOT NULL REFERENCES broadcast_notifications(id) ON DELETE CASCADE,
    account_id          UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    delivered_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    read_at             TIMESTAMPTZ,
    PRIMARY KEY (notification_id, account_id)
);

CREATE INDEX idx_notifications_active ON broadcast_notifications(status, published_at DESC);

-- 7. 客户端脱敏 Bug 自动上报
CREATE TABLE bug_reports (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    error_code              VARCHAR(64) NOT NULL,
    fingerprint             VARCHAR(64) NOT NULL,
    source_process          VARCHAR(16) NOT NULL DEFAULT 'renderer'
                            CHECK (source_process IN ('main', 'renderer', 'local_mcp')),
    severity                VARCHAR(8) NOT NULL DEFAULT 'P2'
                            CHECK (severity IN ('P0', 'P1', 'P2', 'P3')),
    app_version             VARCHAR(32) NOT NULL,
    os_version              VARCHAR(64),
    account_id              UUID REFERENCES accounts(id),
    device_id               UUID REFERENCES client_devices(id),
    task_id                 UUID REFERENCES tasks(id) ON DELETE SET NULL,
    error_message           TEXT NOT NULL,
    stack_trace             TEXT,
    sanitized_breadcrumbs   JSONB NOT NULL DEFAULT '[]'::jsonb,
    diagnostic_bundle_key   TEXT,
    status                  VARCHAR(16) NOT NULL DEFAULT 'open'
                            CHECK (status IN ('open', 'triaging', 'resolved', 'ignored')),
    github_issue_url        TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_bug_reports_status_ver ON bug_reports(status, app_version, created_at DESC);
CREATE INDEX idx_bug_reports_code ON bug_reports(error_code);
CREATE INDEX idx_bug_reports_fingerprint ON bug_reports(fingerprint);

CREATE TRIGGER trg_bug_reports_updated_at BEFORE UPDATE ON bug_reports
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- 8. 不可变事件日志与评测沉淀
CREATE TABLE session_events (
    id                      BIGSERIAL PRIMARY KEY,
    event_uuid              UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    task_id                 UUID NOT NULL REFERENCES tasks(id),
    seq_no                  INT NOT NULL,
    event_type              VARCHAR(32) NOT NULL CHECK (event_type IN (
                                'task_started', 'skill_invoked', 'tool_called',
                                'guard_blocked', 'approval_requested', 'approval_decided',
                                'observe_feedback', 'task_completed', 'error',
                                'elicitation_requested', 'elicitation_answered'
                            )),
    actor_type              VARCHAR(16) NOT NULL CHECK (actor_type IN ('agent', 'user', 'guard', 'system')),
    actor_id                VARCHAR(128),
    ai_employee_version     VARCHAR(32),
    skill_ref               VARCHAR(160),
    payload                 JSONB NOT NULL DEFAULT '{}'::jsonb,
    model_name              VARCHAR(64),
    prompt_tokens           INT NOT NULL DEFAULT 0,
    completion_tokens       INT NOT NULL DEFAULT 0,
    cost_cny                NUMERIC(10, 6) NOT NULL DEFAULT 0.000000,
    department_id           UUID NOT NULL REFERENCES departments(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (task_id, seq_no)
);

CREATE INDEX idx_session_events_task_seq ON session_events(task_id, seq_no);
CREATE INDEX idx_session_events_dept_time ON session_events(department_id, created_at DESC);
CREATE INDEX idx_session_events_type_time ON session_events(event_type, created_at DESC);

-- 8a-2. 任务内多轮消息：同一任务内追加追问 / 修改 / 重新生成，仍复用同一条 Mandate 与 SOP。
-- 被编辑或重新生成替代的消息通过 superseded_by 指向新消息，原始内容保留用于审计追溯。
CREATE TABLE task_messages (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id             UUID NOT NULL REFERENCES tasks(id),
    turn_no             INT NOT NULL CHECK (turn_no >= 1),
    role                VARCHAR(16) NOT NULL CHECK (role IN ('user', 'assistant')),
    content             TEXT NOT NULL DEFAULT '',
    input_files         JSONB NOT NULL DEFAULT '[]'::jsonb,
    superseded_by       UUID REFERENCES task_messages(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_task_messages_task_turn ON task_messages(task_id, turn_no, created_at);
CREATE INDEX idx_task_messages_live ON task_messages(task_id, created_at) WHERE superseded_by IS NULL;

CREATE OR REPLACE FUNCTION prevent_session_events_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'session_events 是只追加（only-append）审计真相源，禁止执行 % 操作', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_session_events_immutable
    BEFORE UPDATE OR DELETE ON session_events
    FOR EACH ROW EXECUTE FUNCTION prevent_session_events_mutation();

-- 8b. 管理面全局审计（策略下发 / OTA / 通知 / Bug / 资产审批 / 登录），同样 only-append
CREATE TABLE admin_audit_logs (
    id                  BIGSERIAL PRIMARY KEY,
    actor_id            UUID REFERENCES accounts(id),
    actor_name          VARCHAR(128),
    action              VARCHAR(64) NOT NULL,
    target_type         VARCHAR(48),
    target_id           VARCHAR(128),
    risk_level          VARCHAR(16) NOT NULL DEFAULT 'low' CHECK (risk_level IN ('low', 'medium', 'high')),
    detail              JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address          VARCHAR(64),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_admin_audit_time ON admin_audit_logs(created_at DESC);
CREATE INDEX idx_admin_audit_action ON admin_audit_logs(action, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_admin_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'admin_audit_logs 是只追加（only-append）审计表，禁止执行 % 操作', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_admin_audit_immutable
    BEFORE UPDATE OR DELETE ON admin_audit_logs
    FOR EACH ROW EXECUTE FUNCTION prevent_admin_audit_mutation();

CREATE TABLE eval_samples (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id          VARCHAR(64) NOT NULL,
    ai_employee_key     VARCHAR(128) NOT NULL,
    source_task_id      UUID REFERENCES tasks(id) ON DELETE SET NULL,
    input_snapshot      JSONB NOT NULL,
    agent_output        JSONB NOT NULL,
    human_verdict       VARCHAR(16) NOT NULL CHECK (human_verdict IN ('accepted', 'corrected', 'rejected')),
    human_correction    JSONB,
    -- 反馈可定位到具体交付物 / SOP 步骤（Issue #4）；为空表示整任务级反馈
    deliverable_id      TEXT,
    step_skill          VARCHAR(128),
    -- 产出该输出的 AI 员工版本，用于按版本聚合质量（旧数据为空时回退当前上架版本）
    employee_version    VARCHAR(32),
    reviewer_id         UUID NOT NULL REFERENCES accounts(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_eval_samples_dataset ON eval_samples(dataset_id, ai_employee_key);

-- 运行期可配置项（键值对）。用于管理端写入模型网关地址/模型/API Key 等。
-- API Key 以 AES-256-GCM 加密后存储（value 形如 v1:iv:tag:cipher），接口永不回传明文。
CREATE TABLE app_settings (
    key                 TEXT PRIMARY KEY,
    value               TEXT NOT NULL,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_app_settings_updated_at BEFORE UPDATE ON app_settings
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

COMMIT;
