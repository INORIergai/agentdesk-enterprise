export interface RoiFinding {
  severity: 'info' | 'warning' | 'error';
  message: string;
}

export interface RoiCheckResult {
  passed: boolean;
  investmentWan: number | null;
  annualBenefitWan: number | null;
  roiPercent: number | null;
  paybackMonths: number | null;
  missing: string[];
  findings: RoiFinding[];
}

const INVEST_KEYWORDS = /投资|投入|预算|成本|费用|支出/;
const BENEFIT_KEYWORDS = /收益|节省|节约|降本|增收|利润|回报|回收/;

interface Amount {
  valueWan: number;
  index: number;
}

function parseAmounts(text: string): Amount[] {
  const out: Amount[] = [];
  const re = /(\d+(?:\.\d+)?)\s*(亿元|万元|万|元)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = Number(m[1]);
    if (!Number.isFinite(raw)) continue;
    const unit = m[2];
    let wan = raw;
    if (unit === '亿元') wan = raw * 10000;
    else if (unit === '万元' || unit === '万') wan = raw;
    else wan = raw / 10000;
    out.push({ valueWan: wan, index: m.index });
  }
  return out;
}

/**
 * Deterministic ROI sanity check (no LLM). The proposal is split into clauses;
 * amounts inherit the category indicated by keywords in the same clause.
 */
export function checkRoi(text: string): RoiCheckResult {
  const findings: RoiFinding[] = [];
  const missing: string[] = [];
  const source = text ?? '';

  const clauses = source.split(/[。；;，,\n]/);
  let offset = 0;
  let investment: number | null = null;
  let benefit: number | null = null;

  for (const clause of clauses) {
    const amounts = parseAmounts(clause);
    if (amounts.length) {
      const invest = INVEST_KEYWORDS.test(clause);
      const gain = BENEFIT_KEYWORDS.test(clause);
      if (invest && !gain) {
        investment = (investment ?? 0) + amounts.reduce((s, a) => s + a.valueWan, 0);
      } else if (gain && !invest) {
        benefit = (benefit ?? 0) + amounts.reduce((s, a) => s + a.valueWan, 0);
      } else if (invest && gain) {
        // Ambiguous clause: prefer the keyword closest to each amount.
        for (const amount of amounts) {
          const around = clause.slice(Math.max(0, amount.index - 20), amount.index + 20);
          if (INVEST_KEYWORDS.test(around) && !BENEFIT_KEYWORDS.test(around)) {
            investment = (investment ?? 0) + amount.valueWan;
          } else if (BENEFIT_KEYWORDS.test(around)) {
            benefit = (benefit ?? 0) + amount.valueWan;
          }
        }
      }
    }
    offset += clause.length + 1;
  }
  void offset;

  if (investment === null) missing.push('未识别到明确的投资/投入金额');
  if (benefit === null) missing.push('未识别到明确的预期年收益金额');

  let roiPercent: number | null = null;
  let paybackMonths: number | null = null;

  if (investment !== null && investment <= 0) {
    findings.push({ severity: 'error', message: '投资金额必须大于 0' });
  }
  if (benefit !== null && benefit <= 0) {
    findings.push({ severity: 'error', message: '预期年收益必须大于 0' });
  }

  if (investment !== null && benefit !== null && investment > 0 && benefit > 0) {
    roiPercent = ((benefit - investment) / investment) * 100;
    paybackMonths = (investment / (benefit / 12));
    roiPercent = Math.round(roiPercent * 100) / 100;
    paybackMonths = Math.round(paybackMonths * 10) / 10;

    if (roiPercent < 0) {
      findings.push({ severity: 'error', message: `ROI 为负（${roiPercent}%），预期收益低于投入` });
    }
    if (paybackMonths > 60) {
      findings.push({
        severity: 'error',
        message: `静态回收期 ${paybackMonths} 个月，超过 60 个月合理上限`,
      });
    } else if (paybackMonths > 36) {
      findings.push({
        severity: 'warning',
        message: `静态回收期 ${paybackMonths} 个月，建议补充收益测算依据`,
      });
    }
  }

  for (const item of missing) findings.push({ severity: 'warning', message: item });

  const passed = missing.length === 0 && !findings.some((f) => f.severity === 'error');
  if (passed && findings.length === 0) {
    findings.push({ severity: 'info', message: 'ROI 测算字段完整且处于合理区间' });
  }
  return {
    passed,
    investmentWan: investment === null ? null : Math.round(investment * 100) / 100,
    annualBenefitWan: benefit === null ? null : Math.round(benefit * 100) / 100,
    roiPercent,
    paybackMonths,
    missing,
    findings,
  };
}
