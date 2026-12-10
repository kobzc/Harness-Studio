import type { AppLocale } from '@hs/protocol';

/**
 * Core-side message catalog for the Layer 0 chat answers (ADR-0022 §6).
 *
 * Only prose is translated. Data (file names, commit SHAs, step ids, statuses coming from
 * the database) is interpolated untouched through `{name}` placeholders.
 * The Spanish catalog is pending human review before the release gate.
 */
const en = {
  'quota.title': 'Available quota (Layer 0)',
  'quota.empty': 'No quota reading recorded yet. Refresh the Quota Radar in the Overview.',
  'quota.summary':
    'Quota window summary ({total} total): {observed} observed, {unavailable} unavailable, {notApplicable} not applicable.',
  'quota.col.provider': 'Provider',
  'quota.col.bucketWindow': 'Bucket / Window',
  'quota.col.state': 'State',
  'quota.col.usage': 'Usage / Status',
  'quota.col.reset': 'Reset',
  'quota.state.observed': 'Observed',
  'quota.state.unavailable': 'Unavailable',
  'quota.state.notApplicable': 'Not applicable',
  'quota.usedPct': '{pct} used',
  'quota.reason': 'reason: {reason}',
  'quota.lastValid': 'last valid: {pct}',
  'quota.lastValidAt': 'last valid: {pct} at {at}',
  'quota.naReason': 'Not applicable ({reason})',
  'quota.naPlan': 'Not applicable to the plan',
  'quota.link': 'Open Quota Radar',

  'changes.title': 'Repository changes',
  'changes.binary': 'binary',
  'changes.clean': 'HEAD {sha}: working tree clean, no pending changes.',
  'changes.summary': 'HEAD {sha}: {count} file(s) changed ({breakdown}).',
  'changes.col.file': 'File',
  'changes.col.kind': 'Type',
  'changes.col.delta': 'Delta',
  'changes.truncated':
    'Showing the first {max} of {total} files. Use the Explorer to inspect all of them.',
  'changes.link': 'Open Explorer (Changes)',

  'validated.title': 'Verification state (SHA-bound)',
  'validated.none':
    'No verification (verify-bundle) recorded for this project yet (current HEAD: {sha}).',
  'validated.stale.head':
    'Warning (stale): the current HEAD ({current}) differs from the HEAD of the last verification ({last}). Re-run verify-bundle before trusting the result.',
  'validated.stale.tree':
    'Warning (stale): the current working tree ({current}) differs from the verified state ({verified}) at HEAD {head}. Re-run verify-bundle.',
  'validated.stale.invalidated':
    'Warning (stale): the last verification at HEAD {head} was invalidated because the tree changed during the run ({from} → {to}). Re-run verify-bundle.',
  'validated.fresh': 'Last verification ({status}) valid for HEAD {sha}, finished at {endedAt}.',
  'validated.col.step': 'Step',
  'validated.col.status': 'Status',
  'validated.col.code': 'Code',
  'validated.col.duration': 'Duration',
  'validated.junit':
    'JUnit: {tests} test(s), {failures} failure(s), {errors} error(s), {skipped} skipped.',
  'validated.skipped': 'Recorded skipped tests ({count}): {names}.',
  'validated.link': 'Open Tasks & Verification',

  'pending.title': 'Spec pending items',
  'pending.empty': 'No Spec items found for this project.',
  'pending.summary':
    'Spec ({total} items): {pending} pending, {unverified} marked without evidence, {stale} with stale verification, {verified} verified.',
  'pending.listTitle': 'Items pending or without current evidence',
  'pending.badge.pending': 'pending',
  'pending.badge.done_unverified': 'marked without evidence',
  'pending.badge.verified_stale': 'stale verification',
  'pending.badge.done_verified': 'verified',
  'pending.evidenceNote': ' · last evidence {sha} at {at}',
  'pending.verified': '{count} item(s) already verified with current evidence{evidence}.',
  'pending.latestEvidence': ' (most recent evidence: HEAD {sha} at {at})',
  'pending.link': 'Open Spec Checklist',

  'lastTask.title': 'Last recorded task',
  'lastTask.empty': 'No SDD task recorded in this project yet.',
  'lastTask.summary': 'Last task ({count} recorded in the project): "{title}", status {status}.',
  'lastTask.col.field': 'Field',
  'lastTask.col.value': 'Value',
  'lastTask.row.title': 'Title',
  'lastTask.row.class': 'Class',
  'lastTask.row.status': 'Status',
  'lastTask.row.specRef': 'Spec reference',
  'lastTask.row.baseSha': 'Base SHA',
  'lastTask.row.baselineChanges': 'Baseline changes',
  'lastTask.row.updatedAt': 'Updated at',
  'lastTask.classUndefined': 'Not defined',
  'lastTask.specRefNone': 'None',
  'lastTask.link': 'Open SDD Tasks',

  'errors.title': 'Recent errors and failures',
  'errors.empty': 'No recent error or failure found in this project verifications or scripts.',
  'errors.summary':
    'Found {count} error/failure occurrence(s) ({verifications} verification(s), {scripts} script(s)).',
  'errors.listTitle': 'Recent failures and quarantines',
  'errors.verification': 'Verification {sha}',
  'errors.verificationStep': 'Verification {sha} · step "{step}"',
  'errors.verificationDetail': 'Status {status} · finished at {endedAt}',
  'errors.script': 'Script "{script}"',
  'errors.link': 'Open Tasks & Verification',

  'lastTask.fixture': 'Latest fixture: {provider}, {status}, routing policy v{version}.',
  'lastTask.checkpoint': 'Checkpoint {id}.',
  'lastTask.sessions': 'Open Sessions',
  'errors.fixture': 'Fixture failure in {provider}',

  'unknown.title': 'Outside Layer 0 (0 tokens)',
  'unknown.intro':
    'Chat Central Layer 0 is 100% deterministic (0 tokens, no LLM call). Pick one of the supported questions below:',
  'unknown.suggestions': 'Quick suggestions (0 tokens)',
} as const;

export type ChatMessageKey = keyof typeof en;

const ptBR: Record<ChatMessageKey, string> = {
  'quota.title': 'Cotas disponíveis (Camada 0)',
  'quota.empty':
    'Nenhuma leitura de cota registrada ainda. Atualize o Radar de Cotas na Visão Geral.',
  'quota.summary':
    'Resumo das janelas de cota ({total} no total): {observed} observada(s), {unavailable} indisponível(is), {notApplicable} não aplicável(is).',
  'quota.col.provider': 'Provedor',
  'quota.col.bucketWindow': 'Bucket / Janela',
  'quota.col.state': 'Estado',
  'quota.col.usage': 'Uso / Status',
  'quota.col.reset': 'Reset',
  'quota.state.observed': 'Observado',
  'quota.state.unavailable': 'Indisponível',
  'quota.state.notApplicable': 'Não aplicável',
  'quota.usedPct': '{pct} usado',
  'quota.reason': 'motivo: {reason}',
  'quota.lastValid': 'última válida: {pct}',
  'quota.lastValidAt': 'última válida: {pct} em {at}',
  'quota.naReason': 'Não aplicável ({reason})',
  'quota.naPlan': 'Não aplicável ao plano',
  'quota.link': 'Abrir Radar de Cotas',

  'changes.title': 'Mudanças no repositório',
  'changes.binary': 'binário',
  'changes.clean': 'HEAD {sha}: árvore de trabalho limpa — nenhuma mudança pendente.',
  'changes.summary': 'HEAD {sha}: {count} arquivo(s) alterado(s) ({breakdown}).',
  'changes.col.file': 'Arquivo',
  'changes.col.kind': 'Tipo',
  'changes.col.delta': 'Delta',
  'changes.truncated':
    'Exibindo os primeiros {max} de {total} arquivos. Use o Explorador para inspecionar todos.',
  'changes.link': 'Abrir Explorador (Mudanças)',

  'validated.title': 'Estado de verificação (SHA-bound)',
  'validated.none':
    'Nenhuma verificação (verify-bundle) foi registrada para este projeto ainda (HEAD atual: {sha}).',
  'validated.stale.head':
    'Aviso (stale): o HEAD atual ({current}) difere do HEAD da última verificação ({last}). Reexecute verify-bundle antes de confiar no resultado.',
  'validated.stale.tree':
    'Aviso (stale): a árvore de trabalho atual ({current}) difere do estado verificado ({verified}) no HEAD {head}. Reexecute verify-bundle.',
  'validated.stale.invalidated':
    'Aviso (stale): a última verificação no HEAD {head} foi invalidada porque a árvore mudou durante a execução ({from} → {to}). Reexecute verify-bundle.',
  'validated.fresh':
    'Última verificação ({status}) válida para HEAD {sha} — finalizada em {endedAt}.',
  'validated.col.step': 'Etapa',
  'validated.col.status': 'Status',
  'validated.col.code': 'Código',
  'validated.col.duration': 'Duração',
  'validated.junit':
    'JUnit: {tests} teste(s), {failures} falha(s), {errors} erro(s), {skipped} pulado(s).',
  'validated.skipped': 'Testes pulados registrados ({count}): {names}.',
  'validated.link': 'Abrir Tarefas & Verificação',

  'pending.title': 'Pendências na Spec',
  'pending.empty': 'Nenhum item de Spec encontrado para este projeto.',
  'pending.summary':
    'Spec ({total} itens): {pending} pendente(s), {unverified} marcado(s) sem evidência, {stale} com verificação obsoleta, {verified} verificado(s).',
  'pending.listTitle': 'Itens pendentes ou sem evidência atual',
  'pending.badge.pending': 'pendente',
  'pending.badge.done_unverified': 'marcado sem evidência',
  'pending.badge.verified_stale': 'verificação obsoleta',
  'pending.badge.done_verified': 'verificado',
  'pending.evidenceNote': ' · última evidência {sha} em {at}',
  'pending.verified': '{count} item(ns) já verificado(s) com evidência atual{evidence}.',
  'pending.latestEvidence': ' (evidência mais recente: HEAD {sha} em {at})',
  'pending.link': 'Abrir Checklist da Spec',

  'lastTask.title': 'Última tarefa registrada',
  'lastTask.empty': 'Nenhuma tarefa SDD registrada neste projeto ainda.',
  'lastTask.summary':
    'Última tarefa ({count} registrada(s) no projeto): "{title}" — status {status}.',
  'lastTask.col.field': 'Campo',
  'lastTask.col.value': 'Valor',
  'lastTask.row.title': 'Título',
  'lastTask.row.class': 'Classe',
  'lastTask.row.status': 'Status',
  'lastTask.row.specRef': 'Referência na Spec',
  'lastTask.row.baseSha': 'Base SHA',
  'lastTask.row.baselineChanges': 'Alterações no baseline',
  'lastTask.row.updatedAt': 'Atualizada em',
  'lastTask.classUndefined': 'Não definida',
  'lastTask.specRefNone': 'Nenhuma',
  'lastTask.link': 'Abrir Tarefas SDD',

  'errors.title': 'Erros e falhas recentes',
  'errors.empty':
    'Nenhum erro ou falha recente encontrado nas verificações ou scripts deste projeto.',
  'errors.summary':
    'Encontrada(s) {count} ocorrência(s) de erro/falha ({verifications} verificação(ões), {scripts} script(s)).',
  'errors.listTitle': 'Falhas e quarentenas recentes',
  'errors.verification': 'Verificação {sha}',
  'errors.verificationStep': 'Verificação {sha} · etapa "{step}"',
  'errors.verificationDetail': 'Status {status} · finalizada em {endedAt}',
  'errors.script': 'Script "{script}"',
  'errors.link': 'Abrir Tarefas & Verificação',

  'lastTask.fixture': 'Última fixture: {provider}, {status}, política de roteamento v{version}.',
  'lastTask.checkpoint': 'Checkpoint {id}.',
  'lastTask.sessions': 'Abrir Sessões',
  'errors.fixture': 'Falha de fixture em {provider}',

  'unknown.title': 'Consulta fora da Camada 0 (0 tokens)',
  'unknown.intro':
    'A Camada 0 do Chat Central é 100% determinística (0 tokens, sem chamada de LLM). Selecione uma das perguntas suportadas abaixo:',
  'unknown.suggestions': 'Sugestões rápidas (0 tokens)',
};

// Pending human review before the release gate (ADR-0022).
const es: Record<ChatMessageKey, string> = {
  'quota.title': 'Cuota disponible (Capa 0)',
  'quota.empty':
    'Aún no hay lecturas de cuota registradas. Actualiza el Radar de Cuotas en la Vista general.',
  'quota.summary':
    'Resumen de ventanas de cuota ({total} en total): {observed} observada(s), {unavailable} no disponible(s), {notApplicable} no aplicable(s).',
  'quota.col.provider': 'Proveedor',
  'quota.col.bucketWindow': 'Bucket / Ventana',
  'quota.col.state': 'Estado',
  'quota.col.usage': 'Uso / Estado',
  'quota.col.reset': 'Reinicio',
  'quota.state.observed': 'Observado',
  'quota.state.unavailable': 'No disponible',
  'quota.state.notApplicable': 'No aplicable',
  'quota.usedPct': '{pct} usado',
  'quota.reason': 'motivo: {reason}',
  'quota.lastValid': 'última válida: {pct}',
  'quota.lastValidAt': 'última válida: {pct} el {at}',
  'quota.naReason': 'No aplicable ({reason})',
  'quota.naPlan': 'No aplicable al plan',
  'quota.link': 'Abrir Radar de Cuotas',

  'changes.title': 'Cambios en el repositorio',
  'changes.binary': 'binario',
  'changes.clean': 'HEAD {sha}: árbol de trabajo limpio, sin cambios pendientes.',
  'changes.summary': 'HEAD {sha}: {count} archivo(s) modificado(s) ({breakdown}).',
  'changes.col.file': 'Archivo',
  'changes.col.kind': 'Tipo',
  'changes.col.delta': 'Delta',
  'changes.truncated':
    'Mostrando los primeros {max} de {total} archivos. Usa el Explorador para inspeccionarlos todos.',
  'changes.link': 'Abrir Explorador (Cambios)',

  'validated.title': 'Estado de verificación (ligado al SHA)',
  'validated.none':
    'Aún no se registró ninguna verificación (verify-bundle) para este proyecto (HEAD actual: {sha}).',
  'validated.stale.head':
    'Aviso (obsoleto): el HEAD actual ({current}) difiere del HEAD de la última verificación ({last}). Vuelve a ejecutar verify-bundle antes de confiar en el resultado.',
  'validated.stale.tree':
    'Aviso (obsoleto): el árbol de trabajo actual ({current}) difiere del estado verificado ({verified}) en el HEAD {head}. Vuelve a ejecutar verify-bundle.',
  'validated.stale.invalidated':
    'Aviso (obsoleto): la última verificación en el HEAD {head} se invalidó porque el árbol cambió durante la ejecución ({from} → {to}). Vuelve a ejecutar verify-bundle.',
  'validated.fresh':
    'Última verificación ({status}) válida para el HEAD {sha}, finalizada el {endedAt}.',
  'validated.col.step': 'Etapa',
  'validated.col.status': 'Estado',
  'validated.col.code': 'Código',
  'validated.col.duration': 'Duración',
  'validated.junit':
    'JUnit: {tests} prueba(s), {failures} fallo(s), {errors} error(es), {skipped} omitida(s).',
  'validated.skipped': 'Pruebas omitidas registradas ({count}): {names}.',
  'validated.link': 'Abrir Tareas y Verificación',

  'pending.title': 'Pendientes de la Spec',
  'pending.empty': 'No se encontraron elementos de Spec para este proyecto.',
  'pending.summary':
    'Spec ({total} elementos): {pending} pendiente(s), {unverified} marcado(s) sin evidencia, {stale} con verificación obsoleta, {verified} verificado(s).',
  'pending.listTitle': 'Elementos pendientes o sin evidencia actual',
  'pending.badge.pending': 'pendiente',
  'pending.badge.done_unverified': 'marcado sin evidencia',
  'pending.badge.verified_stale': 'verificación obsoleta',
  'pending.badge.done_verified': 'verificado',
  'pending.evidenceNote': ' · última evidencia {sha} el {at}',
  'pending.verified': '{count} elemento(s) ya verificado(s) con evidencia actual{evidence}.',
  'pending.latestEvidence': ' (evidencia más reciente: HEAD {sha} el {at})',
  'pending.link': 'Abrir lista de verificación de la Spec',

  'lastTask.title': 'Última tarea registrada',
  'lastTask.empty': 'Aún no hay tareas SDD registradas en este proyecto.',
  'lastTask.summary':
    'Última tarea ({count} registrada(s) en el proyecto): "{title}", estado {status}.',
  'lastTask.col.field': 'Campo',
  'lastTask.col.value': 'Valor',
  'lastTask.row.title': 'Título',
  'lastTask.row.class': 'Clase',
  'lastTask.row.status': 'Estado',
  'lastTask.row.specRef': 'Referencia en la Spec',
  'lastTask.row.baseSha': 'Base SHA',
  'lastTask.row.baselineChanges': 'Cambios en el baseline',
  'lastTask.row.updatedAt': 'Actualizada el',
  'lastTask.classUndefined': 'Sin definir',
  'lastTask.specRefNone': 'Ninguna',
  'lastTask.link': 'Abrir Tareas SDD',

  'errors.title': 'Errores y fallos recientes',
  'errors.empty':
    'No se encontraron errores ni fallos recientes en las verificaciones o scripts de este proyecto.',
  'errors.summary':
    'Se encontraron {count} ocurrencia(s) de error/fallo ({verifications} verificación(es), {scripts} script(s)).',
  'errors.listTitle': 'Fallos y cuarentenas recientes',
  'errors.verification': 'Verificación {sha}',
  'errors.verificationStep': 'Verificación {sha} · etapa "{step}"',
  'errors.verificationDetail': 'Estado {status} · finalizada el {endedAt}',
  'errors.script': 'Script "{script}"',
  'errors.link': 'Abrir Tareas y Verificación',

  'lastTask.fixture': 'Última fixture: {provider}, {status}, política de enrutamiento v{version}.',
  'lastTask.checkpoint': 'Checkpoint {id}.',
  'lastTask.sessions': 'Abrir Sesiones',
  'errors.fixture': 'Fallo de fixture en {provider}',

  'unknown.title': 'Consulta fuera de la Capa 0 (0 tokens)',
  'unknown.intro':
    'La Capa 0 del Chat Central es 100% determinista (0 tokens, sin llamadas a un LLM). Elige una de las preguntas admitidas:',
  'unknown.suggestions': 'Sugerencias rápidas (0 tokens)',
};

const CATALOGS: Readonly<Record<AppLocale, Readonly<Record<ChatMessageKey, string>>>> = {
  'pt-BR': ptBR,
  en,
  es,
};

export type ChatMessageParams = Readonly<Record<string, string | number>>;
export type ChatTranslator = (key: ChatMessageKey, params?: ChatMessageParams) => string;

/** Languages accepted by `chat.ask`; an absent locale resolves to `en`. */
export function resolveChatLocale(locale?: AppLocale): AppLocale {
  return locale ?? 'en';
}

export function createChatTranslator(locale?: AppLocale): ChatTranslator {
  const catalog = CATALOGS[resolveChatLocale(locale)];
  return (key, params) =>
    catalog[key].replace(/\{(\w+)\}/g, (match, name: string) => {
      const value = params?.[name];
      return value === undefined ? match : String(value);
    });
}
