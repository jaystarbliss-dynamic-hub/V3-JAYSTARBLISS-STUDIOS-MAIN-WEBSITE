import {
  tokenizePythonLikeLine,
  BLOCK_METADATA_REGISTRY,
} from '../../../../api/_lib/coding-lab-game/codeTranspiler.ts';

export type CodeSurfaceLanguage =
  | 'python-lab'
  | 'python'
  | 'json'
  | 'javascript'
  | 'html'
  | 'css';

export type CodeTokenRole =
  | 'keyword'
  | 'control'
  | 'function'
  | 'string'
  | 'number'
  | 'comment'
  | 'operator'
  | 'property'
  | 'type'
  | 'punct'
  | 'plain';

export interface StyledCodeToken {
  text: string;
  role: CodeTokenRole;
}

export interface VSCodePalette {
  editorBg: string;
  chromeBg: string;
  border: string;
  gutterBg: string;
  gutterText: string;
  gutterActiveText: string;
  activeLineBg: string;
  selectionBg: string;
  errorLineBg: string;
  foreground: string;
  mutedText: string;
  tokens: Record<CodeTokenRole, string>;
}

/**
 * Authentic VS Code Dark+ & Light+ color tokens matching the reference
 * VS Code / Carbon dark workspace and crisp Light+ editorial mode.
 */
export const VSCODE_PALETTES: Record<'dark' | 'light', VSCodePalette> = {
  dark: {
    editorBg: '#1E1E1E',
    chromeBg: '#252526',
    border: '#333333',
    gutterBg: '#1E1E1E',
    gutterText: '#858585',
    gutterActiveText: '#C6C6C6',
    activeLineBg: '#2A2D2E',
    selectionBg: '#264F78',
    errorLineBg: 'rgba(241, 76, 76, 0.14)',
    foreground: '#D4D4D4',
    mutedText: '#9CDCFE',
    tokens: {
      keyword: '#569CD6',
      control: '#C586C0',
      function: '#DCDCAA',
      string: '#CE9178',
      number: '#B5CEA8',
      comment: '#6A9955',
      operator: '#D4D4D4',
      property: '#9CDCFE',
      type: '#4EC9B0',
      punct: '#808080',
      plain: '#D4D4D4',
    },
  },
  light: {
    editorBg: '#FFFFFF',
    chromeBg: '#F3F4F6',
    border: '#E2E8F0',
    gutterBg: '#FAFAFA',
    gutterText: '#6E7781',
    gutterActiveText: '#1E293B',
    activeLineBg: '#F1F5F9',
    selectionBg: '#ADD6FF',
    errorLineBg: 'rgba(220, 38, 38, 0.08)',
    foreground: '#1E293B',
    mutedText: '#475569',
    tokens: {
      keyword: '#0000FF',
      control: '#AF00DB',
      function: '#795E26',
      string: '#A31515',
      number: '#098658',
      comment: '#008000',
      operator: '#334155',
      property: '#001080',
      type: '#267F99',
      punct: '#64748B',
      plain: '#1E293B',
    },
  },
};

const PYTHON_CONTROL_KEYWORDS = new Set([
  'for',
  'while',
  'if',
  'elif',
  'else',
  'return',
  'break',
  'continue',
  'pass',
  'try',
  'except',
  'finally',
  'with',
  'import',
  'from',
  'as',
]);

const PYTHON_DECL_KEYWORDS = new Set([
  'def',
  'class',
  'in',
  'and',
  'or',
  'not',
  'is',
  'lambda',
  'True',
  'False',
  'None',
  'true',
  'false',
]);

const CODING_LAB_BUILTINS = Array.from(
  new Set(
    Object.values(BLOCK_METADATA_REGISTRY)
      .map((m) => m.codeSignature.split('(')[0].replace(/^(for|while|if|def)\s+.*/, '').trim())
      .filter((s) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s))
  )
);

export const CODING_LAB_PYTHON_BUILTINS = Array.from(
  new Set([
    ...CODING_LAB_BUILTINS,
    'range',
    'print',
    'len',
    'move_forward',
    'move_backward',
    'turn_left',
    'turn_right',
    'jump',
    'face',
    'turn_degrees',
    'fly_forward',
    'swoop_collect',
    'deliver_nest',
    'thrust_forward',
    'boost_thrust',
    'steer_left',
    'steer_right',
    'change_altitude',
    'refuel_cell',
    'dock_landing_pad',
    'set_brush',
    'stamp_tile',
    'move_cursor',
    'mirror_stamp',
    'move_crane',
    'place_pillar',
    'place_beam',
    'place_deck',
    'place_wall',
    'run_load_test',
    'advance_belt',
    'toggle_diverter',
    'process_item',
    'route_to_bin',
    'collect_item',
    'open_door',
    'activate_switch',
    'wait',
    'add_score',
    'lose_life',
    'set_win_score',
    'spawn_coin',
    'path_ahead',
    'path_left',
    'path_right',
    'path_blocked',
    'object_here',
    'goal_reached',
    'sensor_item_color',
  ])
);

const JS_CONTROL_KEYWORDS = new Set([
  'if',
  'else',
  'for',
  'while',
  'return',
  'break',
  'continue',
  'switch',
  'case',
  'default',
  'try',
  'catch',
  'import',
  'export',
  'from',
]);

const JS_DECL_KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'function',
  'async',
  'await',
  'class',
  'extends',
  'new',
  'typeof',
  'true',
  'false',
  'null',
  'undefined',
]);

function mapPythonKindToRole(kind: string, text: string): CodeTokenRole {
  if (kind === 'comment') return 'comment';
  if (kind === 'string') return 'string';
  if (kind === 'number') return 'number';
  if (kind === 'operator') return 'operator';
  if (kind === 'punct') return 'punct';
  if (kind === 'fn') return 'function';
  if (kind === 'keyword') {
    if (PYTHON_CONTROL_KEYWORDS.has(text)) return 'control';
    if (PYTHON_DECL_KEYWORDS.has(text)) return 'keyword';
    return 'keyword';
  }
  return 'plain';
}

function tokenizeJsonLine(line: string): StyledCodeToken[] {
  const out: StyledCodeToken[] = [];
  const regex =
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],:]|\s+|[^\s{}[\],:"]+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    if (match[1]) {
      if (match[2]) {
        out.push({ text: match[1], role: 'property' });
        out.push({ text: match[2], role: 'punct' });
      } else {
        out.push({ text: match[1], role: 'string' });
      }
    } else if (match[3]) {
      out.push({ text: match[3], role: 'keyword' });
    } else if (/^-?\d/.test(match[0])) {
      out.push({ text: match[0], role: 'number' });
    } else if (/^[{}[\],:]$/.test(match[0])) {
      out.push({ text: match[0], role: 'punct' });
    } else {
      out.push({ text: match[0], role: 'plain' });
    }
  }
  return out;
}

function tokenizeJsLine(line: string): StyledCodeToken[] {
  const out: StyledCodeToken[] = [];
  const regex =
    /(\/\/.*$|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b|[{}()[\].,:;]|=>|===|!==|==|!=|<=|>=|[+\-*/%=&|!<>?]+|\s+|.)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    const t = match[0];
    if (t.startsWith('//') || t.startsWith('/*')) {
      out.push({ text: t, role: 'comment' });
    } else if (t.startsWith('"') || t.startsWith("'") || t.startsWith('`')) {
      out.push({ text: t, role: 'string' });
    } else if (/^\d/.test(t)) {
      out.push({ text: t, role: 'number' });
    } else if (JS_CONTROL_KEYWORDS.has(t)) {
      out.push({ text: t, role: 'control' });
    } else if (JS_DECL_KEYWORDS.has(t)) {
      out.push({ text: t, role: 'keyword' });
    } else if (/^[A-Za-z_$]/.test(t)) {
      const rest = line.slice(match.index + t.length);
      if (/^\s*\(/.test(rest)) {
        out.push({ text: t, role: 'function' });
      } else {
        out.push({ text: t, role: 'property' });
      }
    } else if (/^[{}()[\].,:;]$/.test(t)) {
      out.push({ text: t, role: 'punct' });
    } else if (/^(=>|===|!==|==|!=|<=|>=|[+\-*/%=&|!<>?]+)$/.test(t)) {
      out.push({ text: t, role: 'operator' });
    } else {
      out.push({ text: t, role: 'plain' });
    }
  }
  return out;
}

function tokenizeHtmlOrCssLine(line: string, lang: 'html' | 'css'): StyledCodeToken[] {
  const out: StyledCodeToken[] = [];
  if (lang === 'html') {
    const regex = /(<!--[\s\S]*?-->|<\/?[a-zA-Z0-9-]+|\/?>|[a-zA-Z-:]+(?==)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\s+|[^<>"'\s]+)/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(line)) !== null) {
      const t = m[0];
      if (t.startsWith('<!--')) out.push({ text: t, role: 'comment' });
      else if (t.startsWith('<')) out.push({ text: t, role: 'keyword' });
      else if (t === '>' || t === '/>') out.push({ text: t, role: 'punct' });
      else if (t.startsWith('"') || t.startsWith("'")) out.push({ text: t, role: 'string' });
      else if (/^[a-zA-Z-:]+$/.test(t) && line.slice(m.index + t.length).startsWith('=')) {
        out.push({ text: t, role: 'property' });
      } else out.push({ text: t, role: 'plain' });
    }
    return out;
  }

  // CSS
  const regex = /(\/\*.*?\*\/|@[a-zA-Z-]+|#[0-9a-fA-F]{3,8}\b|[a-zA-Z-]+(?=\s*:)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms)?\b|[{}();:,]|\s+|[^\s{}();:,]+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(line)) !== null) {
    const t = m[0];
    if (t.startsWith('/*')) out.push({ text: t, role: 'comment' });
    else if (t.startsWith('@')) out.push({ text: t, role: 'control' });
    else if (t.startsWith('"') || t.startsWith("'")) out.push({ text: t, role: 'string' });
    else if (/^\d/.test(t) || /^#[0-9a-fA-F]{3,8}$/.test(t)) out.push({ text: t, role: 'number' });
    else if (/^[{}();:,]$/.test(t)) out.push({ text: t, role: 'punct' });
    else if (/^[a-zA-Z-]+$/.test(t) && /^\s*:/.test(line.slice(m.index + t.length))) {
      out.push({ text: t, role: 'property' });
    } else {
      out.push({ text: t, role: 'type' });
    }
  }
  return out;
}

export function tokenizeCodeLine(line: string, language: CodeSurfaceLanguage): StyledCodeToken[] {
  if (!line) return [{ text: '', role: 'plain' }];
  if (language === 'json') return tokenizeJsonLine(line);
  if (language === 'javascript') return tokenizeJsLine(line);
  if (language === 'html' || language === 'css') return tokenizeHtmlOrCssLine(line, language);
  return tokenizePythonLikeLine(line).map((tok) => ({
    text: tok.text,
    role: mapPythonKindToRole(tok.kind, tok.text),
  }));
}

export function getLanguageDisplayName(language: CodeSurfaceLanguage): string {
  switch (language) {
    case 'python-lab':
    case 'python':
      return 'Python';
    case 'json':
      return 'JSON';
    case 'javascript':
      return 'JavaScript';
    case 'html':
      return 'HTML';
    case 'css':
      return 'CSS';
    default:
      return 'Code';
  }
}
