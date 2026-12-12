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

type Directory = { entries: { name: string; directory: boolean }[]; nextOffset: number | null };
const doc =
  /(?:^|[\s_./-])(?:specs?|especifica[^\s_./-]*|architecture|arquitetura|arquitectura|plans?|planos?|planejamento|adr|roadmap|requisitos)(?:[\s_./-]|\d|$)/iu;
const documents =
  /\b(sdd|plans?|specs?|especificac\w*|planos?|planning|planejamento|architecture|arquitetura|arquitectura|adr)\b/;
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
const followup =
  /^(?:e |mas |and |y |entao |so |entonces |agora |now |continue\b|continuar\b|proxim[ao]\b|next\b|siguiente\b)/;
const fileName = (text: string) =>
  text.match(/["`“]([^"`”]+)["`”]/u)?.[1] ??
  text.match(/(?:^|\s)([\p{L}\p{N}_./-]+\.[\p{L}\p{N}]{1,12})(?=[\s?.!,]|$)/iu)?.[1];
const providerOf = (text: string) =>
  ['codex', 'claude', 'antigravity'].find((id) => new RegExp(`\\b${id}\\b`).test(text));
const t = (locale: AppLocale, pt: string, en: string, es: string) =>
  ({ 'pt-BR': pt, en, es })[locale];

function textBlock(text: string): ChatAnswerBlock {
  return { kind: 'text', data: { text } };
}
function listBlock(
  items: { label: string; detail?: string; prompt?: string; path?: string; badge?: string }[],
): ChatAnswerBlock {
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
  const remaining = Math.min(
    ...row.connection.quota
      .filter(
        (window) =>
          window.state === 'observed' &&
          Date.parse(window.readAt ?? '') + 300_000 > now &&
          Date.parse(window.resetsAt ?? '') > now,
      )
      .map((window) =>
        Math.min((window.remainingFraction ?? 1) * 100, 100 - (window.usedPct ?? 0)),
      ),
  );
  if (remaining <= 0)
    return t(
      locale,
      'Cota esgotada. Aguarde a renovação.',
      'Quota exhausted. Wait for renewal.',
      'Cuota agotada. Espera la renovación.',
    );
  if (remaining < row.quotaFloor)
    return t(
      locale,
      `A cota está abaixo da reserva de ${row.quotaFloor}%. Ajuste a reserva no Direto ou aguarde a renovação.`,
      `Quota is below your ${row.quotaFloor}% reserve. Adjust it in Direct or wait for renewal.`,
      `La cuota está por debajo de la reserva del ${row.quotaFloor}%. Ajústala en Directo o espera la renovación.`,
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
  const path = fileName(input.text);
  const lastPath = previous && fileName(input.previous ?? '');
  const nextPage = /\b(continu[ea]\w*|proxim[ao]|next|siguiente)\b/.test(normalized);
  const fileTitle = t(locale, 'Arquivos do projeto', 'Project files', 'Archivos del proyecto');
  const unavailable = t(
    locale,
    'Não consegui consultar a pasta ou o arquivo solicitado.',
    'The requested folder or file could not be read.',
    'No se pudo consultar la carpeta o archivo solicitado.',
  );
  if (
    (read && path) ||
    (lastPath &&
      (nextPage || /\b(conteudo|content|contenido|ler|leia|read|leer)\b/.test(normalized)))
  ) {
    const target = path ?? lastPath;
    try {
      const tool = files().find(({ name }) => name === 'read_project_text');
      const position = /\b(?:offset|posição)\s+(\d+)/u;
      let offset = Number(input.text.match(position)?.[1] ?? 0);
      if (nextPage && lastPath === target && !position.test(input.text)) {
        const last = (await tool?.call({
          path: target,
          offset: Number(input.previous?.match(position)?.[1] ?? 0),
        })) as { nextOffset: number | null };
        if (last.nextOffset === null)
          return answer(
            fileTitle,
            ['project.local'],
            [textBlock(t(locale, 'Fim do arquivo.', 'End of file.', 'Fin del archivo.'))],
          );
        offset = last.nextOffset;
      }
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

  const profiles =
    /\b(modelos?|models?|efforts?|esforcos?|esfuerzos?|assinaturas?|subscriptions?|suscripciones?)\b/;
  if (
    /\b(sdd|spec driven|spec kit)\b/.test(normalized) &&
    !listing.test(normalized) &&
    !documents.test(normalized.replace(/sdd|spec kit|spec driven/g, ''))
  ) {
    return answer(
      'SDD',
      ['tasks', 'project.local'],
      [
        textBlock(
          t(
            locale,
            'Registre os requisitos, defina o aceite e organize as etapas. A aprovação salva a versão local. Enviar ao agente é uma ação separada.',
            'Record requirements, define acceptance and organize steps. Approval saves the local version. Sending to an agent is a separate action.',
            'Registra los requisitos, define la aceptación y organiza las etapas. La aprobación guarda la versión local. El envío al agente es una acción separada.',
          ),
        ),
        {
          kind: 'link',
          data: {
            label: t(locale, 'Preparar Spec', 'Prepare Spec', 'Preparar Spec'),
            view: 'tasks',
          },
        },
      ],
    );
  }
  if (/\b(roteamento|routing|enrutamiento|orcamento|presupuesto|budget)\b/.test(normalized)) {
    const version = repos.routingPolicies.getLatest(project.id)?.policyVersion;
    return answer(
      'Routing Studio',
      ['routing_policies'],
      [
        textBlock(
          version
            ? `v${version}`
            : t(locale, 'Sem política salva', 'No saved policy', 'Sin política guardada'),
        ),
        {
          kind: 'link',
          data: {
            label: t(locale, 'Editar perfis', 'Edit profiles', 'Editar perfiles'),
            view: 'routing',
          },
        },
      ],
    );
  }
  if (profiles.test(normalized) || (provider && profiles.test(previous))) {
    const connections =
      direct?.providers().filter((row) => !provider || row.connection.provider === provider) ?? [];
    const items = connections.map((row) => {
      const { provider, plan, version, observedAt } = row.connection;
      const choices = row.targets.map((target) => `${target.model} / ${target.effort}`);
      return {
        label: [provider, plan, version].filter(Boolean).join(' · '),
        detail: [choices.join(', '), connectionDetail(row, locale), observedAt]
          .filter(Boolean)
          .join('\n'),
      };
    });
    return answer(
      t(locale, 'Perfis do Direto', 'Direct profiles', 'Perfiles de Directo'),
      ['providers.connection'],
      [items.length ? listBlock(items) : textBlock(connectionDetail(undefined, locale))],
    );
  }
  if (
    /\b(permissoes|permissao|permissions?|permisos?|comandos?|commands?|editar|escrever|gravar)\b/.test(
      normalized,
    )
  ) {
    const chats =
      direct
        ?.history(project.id, { indexOnly: true })
        .conversations.filter((row) => !provider || row.target.provider === provider) ?? [];
    const labels = {
      read: t(locale, 'Ler a pasta', 'Read folder', 'Leer carpeta'),
      ask: t(locale, 'Aprovar cada edição', 'Approve each edit', 'Aprobar cada edición'),
      write: t(locale, 'Editar a pasta', 'Edit folder', 'Editar carpeta'),
      off: t(locale, 'Acesso revogado', 'Access revoked', 'Acceso revocado'),
    };
    return answer(
      t(
        locale,
        'Permissões das conversas',
        'Conversation permissions',
        'Permisos de las conversaciones',
      ),
      ['direct_conversations', 'settings'],
      [
        textBlock(
          t(
            locale,
            'No Direto, escolha Arquivos para mudar o acesso da conversa. Para rodar testes, marque a opção de comandos antes de enviar. Cada comando pede confirmação. Revogar acesso interrompe o turno ativo.',
            'Use Files in Direct to change access. Enable command requests before sending to run tests. Each command requires confirmation. Revoking access stops the active turn.',
            'Usa Archivos en Directo para cambiar el acceso. Activa los comandos antes de enviar para ejecutar pruebas. Cada comando requiere confirmación. Revocar el acceso detiene el turno activo.',
          ),
        ),
        ...(chats.length
          ? [
              listBlock(
                chats.slice(0, 15).map((row) => ({
                  label: row.title,
                  detail: `${row.target.provider} · ${labels[row.permission ?? 'read']}`,
                })),
              ),
            ]
          : []),
      ],
    );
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
    /\b(atividades?|activity|activities|actividad|entregas?|deliveries)\b/.test(normalized) ||
    (followup.test(normalized) &&
      (agents.test(previous) || talks.test(previous)) &&
      (doing.test(normalized) || completion.test(normalized)))
  ) {
    const directHistory = direct?.history(project.id);
    const conversations = directHistory?.conversations ?? [];
    const operationList = operations?.store.list(project.id) ?? [];
    const done = completion.test(normalized);
    const actionable =
      !talks.test(normalized) || doing.test(normalized) || agents.test(normalized) || done;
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
      .filter(
        ({ status, conversationId }) =>
          (!provider ||
            conversations.some(
              (chat) => chat.id === conversationId && chat.target.provider === provider,
            )) &&
          status === (done ? 'done' : 'running'),
      )
      .reverse();
    const items = turns.slice(0, 15).map((turn) => {
      const chat = conversations.find((entry) => entry.id === turn.conversationId);
      const files = turn.tools?.filter(({ state }) => state === 'file').map(({ name }) => name);
      return {
        label: `${chat?.target.provider ?? ''} · ${turn.prompt.slice(0, 120)}`,
        badge: String(turn.status),
        detail: (done ? files?.join(', ') || turn.response.slice(0, 360) : turn.activity) ?? '',
      };
    });
    for (const run of operationList
      .filter((run) => !provider || run.provider === provider)
      .filter(({ status }) =>
        done ? status === 'done' : status === 'running' || status === 'starting',
      )
      .slice(0, 15)) {
      const task = repos.tasks.getById(run.taskId);
      items.push({
        label: `${run.provider} · ${task?.title ?? run.id}`,
        badge: run.status,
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
  const ordinal = normalized.match(
    /\b(primeir[oa]|first|primer[oa]?|segund[oa]|second|terceir[oa]|third|tercer[oa]?|[1-9]\d?)\b/,
  )?.[1];
  const pick =
    ordinal &&
    /\b(abr[ae]|leia|ler|open|read|leer|lee|mostre|show|muestra)\b/.test(normalized) &&
    documents.test(normalizeChatQuery(input.previous ?? ''))
      ? ordinal
      : null;
  const query = pick ? normalizeChatQuery(input.previous ?? '') : normalized;
  const docsOnly = documents.test(query) && !pending.test(query);
  if (listing.test(normalized) || docsOnly) {
    const list = files().find(({ name }) => name === 'list_project_files');
    const readDir = async (path: string): Promise<Directory> => {
      const entries: Directory['entries'] = [];
      let offset: number | null = 0;
      do {
        const page = (await list?.call({ path, offset })) as Directory;
        entries.push(...page.entries);
        offset = page.nextOffset;
      } while (offset !== null && entries.length < 2000);
      return { entries, nextOffset: offset };
    };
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
      const specs = /\b(specs?|especificac\w*|sdd)\b/.test(query);
      const plans = /\b(planos?|plans?|planejamento|planning)\b/.test(query);
      const relevant = found.filter((entry) => {
        if (!docsOnly) return true;
        if (entry.directory || !doc.test(entry.path)) return false;
        if (specs === plans) return true;
        return specs
          ? /(?:^|[\s_./-])(?:specs?|especifica|sdd)/iu.test(entry.path)
          : /(?:^|[\s_./-])(?:plan|roadmap)/iu.test(entry.path);
      });
      if (pick) {
        const index = /^\d/.test(pick)
          ? Number(pick)
          : /^(seg|sec)/.test(pick)
            ? 2
            : /^(ter|thi)/.test(pick)
              ? 3
              : 1;
        const selected =
          relevant[
            (Number(query.match(/\b(?:pagina|page)\s+(\d+)/)?.[1] ?? 1) - 1) * 40 + index - 1
          ];
        if (!selected || selected.path.includes('"'))
          return answer(fileTitle, ['project.local'], [textBlock(unavailable)]);
        return answerWorkspace({
          ...input,
          text: `read "${selected.path}"`,
          previous: undefined,
        });
      }
      const start = Math.max(1, Number(normalized.match(/\b(?:pagina|page)\s+(\d+)/)?.[1] ?? 1));
      const offset = (start - 1) * 40;
      return answer(
        fileTitle,
        ['project.local'],
        [
          ...(relevant.length > offset
            ? [
                listBlock(
                  relevant.slice(offset, offset + 40).map(({ path, directory }) => ({
                    label: directory ? `${path}/` : path,
                    ...(!directory
                      ? { path, prompt: `${t(locale, 'Ler', 'Read', 'Leer')} "${path}"` }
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
          ...(relevant.length > offset + 40
            ? [
                listBlock([
                  {
                    label: t(locale, 'Próxima página', 'Next page', 'Página siguiente'),
                    prompt: `${input.text.replace(/\s*(?:página|page)\s+\d+$/iu, '')} ${t(locale, 'página', 'page', 'página')} ${start + 1}`,
                  },
                ]),
              ]
            : []),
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
