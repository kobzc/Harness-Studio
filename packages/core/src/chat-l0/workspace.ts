import type { AppLocale, ChatAnswer, ChatAnswerBlock, DirectProvider, Project } from '@hs/protocol';
import { projectFileTools } from '../bridge/project-files.js';
import type { Repositories } from '../db/repos/index.js';
import type { DirectChatService } from '../runs/direct-chat.js';
import type { OperationalService } from '../runs/operational.js';
import { normalizeChatQuery } from './intents.js';

type Input = {
  project: Project;
  text: string;
  previous?: string;
  locale: AppLocale;
  asOf: string;
  repos: Repositories;
  direct?: DirectChatService;
  operations?: OperationalService;
};

const directoryPage = { path: '', offset: 0 };
type Directory = { entries: { name: string; directory: boolean }[]; nextOffset: number | null };
const doc =
  /(?:^|[\s_./-])(?:specs?|especifica[^\s_./-]*|architecture|arquitetura|arquitectura|plans?|planos?|planejamento|adr|roadmap|requisitos)(?:[\s_./-]|\d|$)/iu;
const documents =
  /\b(specs?|especificac\w*|planos?|planning|planejamento|architecture|arquitetura|arquitectura|adr)\b/;
const listing = /\b(arquivos?|files?|archivos?|pastas?|folders?)\b/;
const talks = /\b(conversas?|conversations?|sessions?|sessoes|sesiones|chats?)\b/;
const agents = /\b(agentes?|agents?|harnesses?)\b/;
const completion =
  /\b(conclui\w*|entreg\w*|termin\w*|finaliz\w*|complet\w*|finished|done|deliver\w*)\b/;
const doing =
  /\b(trabalh\w*|fazendo|doing|working|active|ativos?|andamento|rodando|ejecutando|running)\b/;
const open = /\b(abert\w*|open|abiert\w*)\b/;
const pending = /\b(pend\w*|falta\w*|backlog|restam|remain\w*|por fazer|por hacer)\b/;
const tasks = /\b(tarefas?|tareas?|tasks?)\b/;
const blockers =
  /\b(bloque\w*|indispon\w*|blocked|unavailable|disabled|nao consigo|not working|no puedo)\b/;
const config =
  /\b(configur\w*|setup|onboarding|como (?:uso|usar|comeco|comecar)|how (?:do i|to) (?:start|set up|use))\b/;
const followup = /^(?:e |mas |and |y |entao |so |entonces |agora |now )/;
const providerOf = (text: string) =>
  ['codex', 'claude', 'antigravity'].find((id) => new RegExp(`\\b${id}\\b`).test(text));
const t = (locale: AppLocale, pt: string, en: string, es: string) =>
  ({ 'pt-BR': pt, en, es })[locale];

function textBlock(text: string): ChatAnswerBlock {
  return { kind: 'text', data: { text } };
}
function listBlock(items: { label: string; detail?: string; prompt?: string }[]): ChatAnswerBlock {
  return { kind: 'list', data: { items } };
}

function connectionDetail(row: DirectProvider | undefined, locale: AppLocale) {
  if (!row || row.connection.state === 'unchecked')
    return t(
      locale,
      'Sem leitura da CLI. Selecione o harness no Direto e clique em Verificar conexão.',
      'CLI status is unknown. Select the harness in Direct and check the connection.',
      'Estado de la CLI desconocido. Selecciona el harness en Directo y verifica la conexión.',
    );
  if (row.connection.state === 'not_installed')
    return t(
      locale,
      'Instale a CLI oficial e verifique a conexão.',
      'Install the official CLI and check its connection.',
      'Instala la CLI oficial y verifica la conexión.',
    );
  if (row.connection.state === 'sign_in_required' || row.connection.auth === 'api_key')
    return t(
      locale,
      'Entre na CLI com a conta da assinatura e atualize a conexão.',
      'Sign in with the subscription account and refresh the connection.',
      'Inicia sesión con la cuenta de suscripción y actualiza la conexión.',
    );
  if (row.connection.state !== 'connected' || !row.targets.length)
    return t(
      locale,
      'A CLI não oferece uma combinação homologada. Verifique a versão e a conexão.',
      'The CLI did not offer an approved model profile. Check its version and connection.',
      'La CLI no ofrece un perfil homologado. Verifica la versión y la conexión.',
    );
  const now = Date.now();
  const floor = row.connection.quota.some(
    (window) =>
      window.state === 'observed' &&
      Date.parse(window.readAt ?? '') + 300_000 > now &&
      window.resetsAt &&
      Date.parse(window.resetsAt) > now &&
      (window.remainingFraction ?? 1 - (window.usedPct ?? 0) / 100) < 0.15,
  );
  if (floor)
    return t(
      locale,
      'A última leitura válida mostrou menos de 15% de cota. Aguarde a renovação ou escolha outro harness.',
      'The last current reading was under the 15% quota floor. Wait for renewal or choose another harness.',
      'La última lectura vigente fue inferior al 15%. Espera la renovación o elige otro harness.',
    );
  const recent = row.connection.quota.some(
    ({ state, readAt, resetsAt }) =>
      state === 'observed' &&
      Date.parse(readAt ?? '') + 300_000 > now &&
      Date.parse(resetsAt ?? '') > now,
  );
  if (!recent)
    return t(
      locale,
      'Sem cota vigente na última leitura. Verifique a conexão para atualizar.',
      'No current quota reading. Check the connection to refresh it.',
      'No hay una lectura vigente de cuota. Verifica la conexión para actualizarla.',
    );
  if (row.connection.provider === 'antigravity')
    return t(
      locale,
      'O envio exige confirmar a mesma conta e o saldo zero no Google One quando a CLI não informa o valor.',
      'Sending requires same-account and Google One zero-balance confirmation when the CLI does not report the amount.',
      'Para enviar se requiere confirmar la misma cuenta y saldo cero en Google One cuando la CLI no indica el importe.',
    );
  if (row.connection.provider === 'claude')
    return t(
      locale,
      'Se o envio pedir confirmação de cobrança, verifique se Extra Usage está desligado na conta autenticada do Claude Code.',
      'If sending asks for a billing confirmation, verify Extra Usage is off on the signed-in Claude Code account.',
      'Si el envío pide confirmación de cobro, verifica que Extra Usage esté desactivado en la cuenta activa de Claude Code.',
    );
  return t(
    locale,
    'O perfil está disponível. A assinatura e a cota serão revalidadas no envio.',
    'The profile is available. Subscription and quota are checked again at send time.',
    'El perfil está disponible. La suscripción y la cuota se validan al enviar.',
  );
}

/** Answers only from the active desktop project and cached application evidence. */
export async function answerWorkspace(input: Input): Promise<ChatAnswer | undefined> {
  const { project, locale, repos, direct, operations } = input;
  const normalized = normalizeChatQuery(input.text);
  const previous = followup.test(normalized) ? normalizeChatQuery(input.previous ?? '') : '';
  const provider = providerOf(normalized) ?? providerOf(previous);
  const answer = (title: string, source: string[], blocks: ChatAnswerBlock[]): ChatAnswer => ({
    intent: 'project_files',
    title,
    asOf: input.asOf,
    sources: source,
    blocks,
  });
  const files = () =>
    projectFileTools(project.rootPath, false, AbortSignal.timeout(4500), async () => {});
  const read = /\b(?:ler|leia|abra|mostra\w*|read|open|leer|muestra)\b/iu.test(input.text);
  const path =
    input.text.match(/["`“]([^"`”]+)["`”]/u)?.[1] ??
    input.text.match(
      /(?:^|\s)([\p{L}\p{N}_./-]+\.(?:md|txt|json|yaml|toml|ts|py|rst))(?=[\s?.!,]|$)/iu,
    )?.[1];
  const lastPath =
    previous &&
    input.previous?.match(
      /(?:^|\s)([\p{L}\p{N}_./-]+\.(?:md|txt|json|yaml|toml|ts|py|rst))(?=[\s?.!,]|$)/iu,
    )?.[1];
  const fileTitle = t(locale, 'Arquivos do projeto', 'Project files', 'Archivos del proyecto');
  const unavailable = t(
    locale,
    'Não consegui consultar a pasta ou o arquivo solicitado.',
    'The requested folder or file could not be read.',
    'No se pudo consultar la carpeta o archivo solicitado.',
  );
  if (
    (read && path) ||
    (lastPath && /\b(conteudo|content|contenido|ler|leia|read|leer)\b/.test(normalized))
  ) {
    const target = path ?? lastPath;
    try {
      const tool = files().find(({ name }) => name === 'read_project_text');
      const offset = Number(input.text.match(/\b(?:offset|posição)\s+(\d+)/u)?.[1] ?? 0);
      const data = (await tool?.call({ path: target, offset })) as {
        content: string;
        nextOffset: number | null;
      };
      const blocks = [textBlock(data.content)];
      if (data.nextOffset !== null) {
        const next = `${t(locale, 'Ler', 'Read', 'Leer')} "${target}" offset ${data.nextOffset}`;
        blocks.push(
          listBlock([
            {
              label: t(locale, 'Ler próxima parte', 'Read next part', 'Leer siguiente parte'),
              prompt: next,
            },
          ]),
        );
      }
      return answer(fileTitle, ['project.local'], blocks);
    } catch {
      return answer(fileTitle, ['project.local'], [textBlock(unavailable)]);
    }
  }

  if (
    (provider && (blockers.test(normalized) || config.test(normalized))) ||
    (blockers.test(normalized) && agents.test(normalized))
  ) {
    const options = direct?.providers() ?? [];
    const providers = provider ? [provider] : ['codex', 'claude', 'antigravity'];
    return answer(
      t(
        locale,
        'Disponibilidade dos harnesses',
        'Harness availability',
        'Disponibilidad de harnesses',
      ),
      ['providers.connection', 'quota.latest'],
      [
        listBlock(
          providers.map((label) => ({
            label,
            detail: connectionDetail(
              options.find(({ connection }) => connection.provider === label),
              locale,
            ),
            prompt: t(
              locale,
              `Como configuro ${label}?`,
              `How do I set up ${label}?`,
              `¿Cómo configuro ${label}?`,
            ),
          })),
        ),
      ],
    );
  }
  if (config.test(normalized)) {
    return answer(
      t(
        locale,
        'Configurar o Harness Studio',
        'Set up Harness Studio',
        'Configurar Harness Studio',
      ),
      ['HS · Dispatcher / ADR-0024 / ADR-0027'],
      [
        textBlock(
          t(
            locale,
            'Abra uma pasta e selecione Direto. Escolha o harness, entre pela CLI oficial se necessário e verifique sua conexão. Selecione um perfil disponível. O agente lê a pasta ao enviar. Use o controle de permissões da conversa para aprovar edições individualmente ou autorizar a pasta. No Orquestrador, configure a política da equipe no Routing Studio.',
            'Open a folder and select Direct. Pick the harness, sign into the official CLI if needed, and check its connection. Choose an available profile. The agent reads the folder when you send. Use conversation permissions to approve edits individually or grant folder editing. For Orchestrator, set the team policy in Routing Studio.',
            'Abre una carpeta y selecciona Directo. Elige el harness, inicia sesión en la CLI oficial si hace falta y verifica la conexión. Selecciona un perfil disponible. El agente lee la carpeta al enviar. Usa los permisos para aprobar ediciones individuales o autorizar la carpeta. En Orquestador, configura la política en Routing Studio.',
          ),
        ),
      ],
    );
  }

  if (
    talks.test(normalized) ||
    agents.test(normalized) ||
    (followup.test(normalized) &&
      (agents.test(previous) || talks.test(previous)) &&
      (doing.test(normalized) || completion.test(normalized)))
  ) {
    const directHistory = direct?.history(project.id);
    const conversations = directHistory?.conversations ?? [];
    const operationList = operations?.store.list(project.id) ?? [];
    const done = completion.test(normalized);
    const actionable = doing.test(normalized) || agents.test(normalized) || done;
    if (!actionable) {
      const db = direct?.storeSummary(project.id);
      const total = db?.total ?? conversations.length;
      const active = db?.active ?? 0;
      return answer(
        t(locale, 'Conversas do projeto', 'Project conversations', 'Conversaciones del proyecto'),
        ['direct_conversations', 'runs'],
        [
          textBlock(
            t(
              locale,
              open.test(normalized)
                ? `${total} conversas disponíveis para continuar. ${active} em execução agora.`
                : `${total} conversas diretas registradas. ${active} em execução agora.`,
              `${total} direct conversations on record. ${active} running now.`,
              `${total} conversaciones directas registradas. ${active} en ejecución.`,
            ),
          ),
          listBlock(
            conversations
              .slice(0, 15)
              .map(({ title, target }) => ({ label: title, detail: target.provider })),
          ),
        ],
      );
    }
    const turns = (directHistory?.turns ?? [])
      .filter(({ status }) => status === (done ? 'done' : 'running'))
      .reverse();
    const items = turns.slice(0, 15).map((turn) => {
      const chat = conversations.find((entry) => entry.id === turn.conversationId);
      const files = turn.tools?.filter(({ state }) => state === 'file').map(({ name }) => name);
      return {
        label: `${chat?.target.provider ?? ''} · ${turn.prompt.slice(0, 120)}`,
        detail: (done ? files?.join(', ') || turn.response.slice(0, 360) : turn.activity) ?? '',
      };
    });
    for (const run of operationList
      .filter(({ status }) =>
        done ? status === 'done' : status === 'running' || status === 'starting',
      )
      .slice(0, 15)) {
      const task = repos.tasks.getById(run.taskId);
      items.push({
        label: `${run.provider} · ${task?.title ?? run.id}`,
        detail: done ? (run.result?.slice(0, 360) ?? '') : run.status,
      });
    }
    return answer(
      done
        ? t(locale, 'Entregas recentes', 'Recent deliveries', 'Entregas recientes')
        : t(locale, 'Agentes em atividade', 'Active agents', 'Agentes activos'),
      ['direct_turns', 'direct_activity', 'runs'],
      [
        items.length
          ? listBlock(items)
          : textBlock(
              t(
                locale,
                'Sem registros correspondentes neste projeto.',
                'No matching records in this project.',
                'No hay registros correspondientes en el proyecto.',
              ),
            ),
      ],
    );
  }
  if (
    (tasks.test(normalized) && pending.test(normalized)) ||
    (tasks.test(previous) && pending.test(normalized))
  ) {
    const entries = repos.tasks
      .listByProject(project.id)
      .filter(
        ({ status }) =>
          !['completed_verified', 'completed_unverified', 'cancelled'].includes(status),
      );
    return answer(
      t(locale, 'Tarefas pendentes', 'Pending tasks', 'Tareas pendientes'),
      ['tasks'],
      [
        entries.length
          ? listBlock(
              entries.slice(0, 40).map(({ title, status }) => ({ label: title, detail: status })),
            )
          : textBlock(
              t(
                locale,
                'Sem tarefas pendentes registradas.',
                'No pending tasks on record.',
                'No hay tareas pendientes registradas.',
              ),
            ),
      ],
    );
  }
  const docsOnly = documents.test(normalized) && !pending.test(normalized);
  if (listing.test(normalized) || docsOnly) {
    const list = files().find(({ name }) => name === 'list_project_files');
    const readDir = async (path: string): Promise<Directory> =>
      (await list?.call({ ...directoryPage, path })) as Directory;
    try {
      const root = await readDir('');
      const rootItems = root.entries.map((entry) => ({ ...entry, path: entry.name }));
      const found = [...rootItems];
      if (docsOnly) {
        const queue = rootItems.filter(
          (entry) =>
            entry.directory &&
            /^(docs|specs|architecture|arquitetura|adr|plans|planejamento|requisitos|documenta)/i.test(
              entry.name,
            ),
        );
        for (let i = 0; i < Math.min(queue.length, 30); i++) {
          const folder = queue[i];
          if (!folder) continue;
          const part = await readDir(folder.path).catch(() => null);
          for (const item of part?.entries ?? []) {
            const entry = { ...item, path: `${folder.path}/${item.name}` };
            found.push(entry);
            if (entry.directory && entry.path.split('/').length < 5) queue.push(entry);
          }
        }
      }
      const relevant = found.filter(
        (entry) => !docsOnly || (!entry.directory && doc.test(entry.path)),
      );
      return answer(
        fileTitle,
        ['project.local'],
        [
          ...(relevant.length
            ? [
                listBlock(
                  relevant.slice(0, 40).map(({ path, directory }) => ({
                    label: directory ? `${path}/` : path,
                    ...(!directory
                      ? { prompt: `${t(locale, 'Ler', 'Read', 'Leer')} "${path}"` }
                      : {}),
                  })),
                ),
              ]
            : [
                textBlock(
                  t(
                    locale,
                    'Nenhum resultado no escopo consultado.',
                    'No results in the inspected scope.',
                    'No hay resultados en el ámbito consultado.',
                  ),
                ),
              ]),
          ...(docsOnly
            ? [
                textBlock(
                  t(
                    locale,
                    'Busca na raiz e nas pastas usuais de documentação.',
                    'Search covered the root and standard documentation folders.',
                    'La búsqueda cubrió la raíz y las carpetas habituales de documentación.',
                  ),
                ),
              ]
            : []),
        ],
      );
    } catch {
      return answer(fileTitle, ['project.local'], [textBlock(unavailable)]);
    }
  }
}
