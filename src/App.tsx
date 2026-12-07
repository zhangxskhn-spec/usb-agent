import {
  ArrowDown,
  DownloadSimple,
  Drop,
  Laptop,
  Moon,
  Power,
  SidebarSimple,
  Sun,
  Warning,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  approveTool,
  browseFs,
  createSession,
  deleteSession,
  exportSession,
  getConfig,
  getSession,
  importLegacyKeys,
  listSessions,
  openInExplorer,
  shutdownSystem,
  stopRun,
  streamChatTurn,
  updateSession,
} from '@/api';
import { BalanceBar } from '@/components/BalanceBar';
import { Composer } from '@/components/Composer';
import { EmptyHome } from '@/components/EmptyHome';
import { FolderPickerDialog } from '@/components/FolderPickerDialog';
import { GlobalSearchDialog } from '@/components/GlobalSearchDialog';
import { MessageList } from '@/components/MessageList';
import { PermissionPrompt } from '@/components/PermissionPrompt';
import { SettingsDialog } from '@/components/SettingsDialog';
import { Sidebar } from '@/components/Sidebar';
import { AquaBackdrop } from '@/plugins/aqua/AquaBackdrop';
import { hasUserAquaPreference, useAquaSettings } from '@/plugins/aqua/aqua-settings';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { CardFrame, CardSurface, ResizeGutter } from '@/components/ui/card-primitives';
import { TooltipProvider } from '@/components/ui/tooltip';
import type {
  ChatMessage,
  ImageAttachment,
  PendingApproval,
  PermissionMode,
  PublicConfig,
  SessionDetail,
  SessionMeta,
  TurnStep,
} from '@/types';

function labelForCwd(cwd: string) {
  if (!cwd || cwd === '@workspace') return 'U盘工作区';
  const normalized = cwd.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || cwd;
}

export default function App() {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [activeSession, setActiveSession] = useState<SessionDetail | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(232);
  const [privacyMode, setPrivacyMode] = useState(false);

  const [inputText, setInputText] = useState('');
  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [selectedModel, setSelectedModel] = useState('deepseek-flash');
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('auto');
  const [cwd, setCwd] = useState('@workspace');

  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setShowScrollDown(false);
  }, [activeSession?.id]);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const [folderCreateMode, setFolderCreateMode] = useState(false);
  const [quickLinks, setQuickLinks] = useState<Array<{ label: string; path: string; kind: string }>>([
    { label: 'U盘工作区', path: '@workspace', kind: 'workspace' },
  ]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false,
  );
  const [aquaSettings, updateAquaSettings] = useAquaSettings();
  const [balanceRefresh, setBalanceRefresh] = useState(0);
  const [toast, setToast] = useState('');
  const [exited, setExited] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    confirmText?: string;
    danger?: boolean;
    onConfirm: () => void;
  }>({ open: false, title: '', message: '', onConfirm: () => {} });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2800);
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await listSessions(''));
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    getConfig()
      .then((cfg) => {
        setConfig(cfg);
        setSelectedModel(cfg.defaultModel || 'deepseek-flash');
        setPermissionMode(cfg.defaultPermissionMode || 'auto');
        setPrivacyMode(Boolean(cfg.privacyModeDefault));
        // 低内存老机（<= 4.5GB，如 3.9GB 机房机）且用户未手动保存偏好时，默认关闭 Aqua 流体以节省约 100MB 内存
        if (cfg.totalMemGb && cfg.totalMemGb <= 4.5 && !hasUserAquaPreference()) {
          updateAquaSettings({ enabled: false });
          showToast(`本机内存 ${cfg.totalMemGb}GB，已自动启用轻量界面（右上角水滴可随时开启玻璃效果）`);
        }
      })
      .catch(() => {});
    refreshSessions();
    browseFs('@computer')
      .then((res) => {
        if (Array.isArray(res.quickLinks) && res.quickLinks.length) setQuickLinks(res.quickLinks);
      })
      .catch(() => {});
  }, [refreshSessions]);

  // Ctrl+K / ⌘K 全局搜索快捷键（对标 CodePilot）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 监听 .dark 类变化，确保顶栏快捷切换与设置面板同步
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setIsDark(root.classList.contains('dark'));
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  const handleToggleQuickTheme = () => {
    const next = isDark ? 'light' : 'dark';
    try { localStorage.setItem('xz-color-scheme', next); } catch { /* ignore */ }
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) meta.content = next;
    document.documentElement.classList.toggle('dark', next === 'dark');
    setIsDark(next === 'dark');
  };

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const handleNewChat = () => {
    if (activeRunId) {
      stopRun(activeRunId).catch(() => {});
      setActiveRunId(null);
      setPendingApproval(null);
    }
    setActiveSession(null);
    setInputText('');
    setImages([]);
    if (config) {
      setSelectedModel(config.defaultModel || 'deepseek-flash');
      setPermissionMode(config.defaultPermissionMode || 'auto');
    }
    setCwd('@workspace');
  };

  const handleSelectSession = async (id: string) => {
    if (activeRunId) {
      showToast('请先等待或停止当前任务');
      return;
    }
    try {
      const detail = await getSession(id);
      setActiveSession(detail);
      setSelectedModel(detail.model || config?.defaultModel || 'deepseek-flash');
      setPermissionMode(detail.permissionMode || config?.defaultPermissionMode || 'auto');
      setCwd(detail.cwd || '@workspace');
      setTimeout(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }, 30);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '加载会话失败');
    }
  };

  const handleRenameSession = async (id: string, title: string) => {
    try {
      const updated = await updateSession(id, { title, manual: true });
      if (activeSession?.id === id) setActiveSession(updated);
      refreshSessions();
    } catch (e) {
      showToast(e instanceof Error ? e.message : '重命名失败');
    }
  };

  const handleDeleteSession = (id: string, title: string) => {
    setConfirmState({
      open: true,
      title: '删除对话',
      message: `确定删除「${title}」吗？此操作不可恢复。`,
      confirmText: '删除',
      danger: true,
      onConfirm: async () => {
        try {
          await deleteSession(id);
          if (activeSession?.id === id) handleNewChat();
          refreshSessions();
        } catch (e) {
          showToast(e instanceof Error ? e.message : '删除失败');
        }
      },
    });
  };

  const handleCwdChange = async (nextCwd: string) => {
    setCwd(nextCwd);
    if (activeSession) {
      try {
        const updated = await updateSession(activeSession.id, { cwd: nextCwd });
        setActiveSession(updated);
        refreshSessions();
      } catch { /* ignore */ }
    }
    showToast(`工作目录已切换为：${labelForCwd(nextCwd)}`);
  };

  const handleModelChange = async (nextModel: string) => {
    setSelectedModel(nextModel);
    if (activeSession) {
      try {
        const updated = await updateSession(activeSession.id, { model: nextModel });
        setActiveSession(updated);
      } catch { /* ignore */ }
    }
  };

  const handlePermChange = async (nextPerm: PermissionMode) => {
    setPermissionMode(nextPerm);
    if (activeSession) {
      try {
        const updated = await updateSession(activeSession.id, { permissionMode: nextPerm });
        setActiveSession(updated);
      } catch { /* ignore */ }
    }
  };

  const handleImportLegacy = async () => {
    try {
      const res = await importLegacyKeys();
      if (res.ok) {
        setConfig(res.data);
        showToast('已成功从旧版 U盘AI助手 导入密钥');
      } else {
        showToast(res.result?.reason || '未找到旧版密钥');
      }
    } catch {
      showToast('导入失败');
    }
  };

  const sendMessage = async (overrideText?: string, overrideImages?: ImageAttachment[]) => {
    const text = (overrideText !== undefined ? overrideText : inputText).trim();
    const imgs = overrideImages !== undefined ? overrideImages : images;
    if (!text && imgs.length === 0) return;

    if (config && !config.deepseekKeySet && !config.mimoKeySet) {
      setSettingsOpen(true);
      showToast('请先配置 DeepSeek API Key');
      return;
    }

    let targetSession = activeSession;
    if (!targetSession) {
      try {
        targetSession = await createSession({ cwd, model: selectedModel, permissionMode });
        setActiveSession(targetSession);
      } catch (e) {
        showToast(e instanceof Error ? e.message : '创建会话失败');
        return;
      }
    }

    const sid = targetSession.id;
    const now = Date.now();
    const optimisticUser: ChatMessage = {
      id: `tmp-u-${now}`,
      role: 'user',
      content: text,
      images: imgs,
      createdAt: now,
    };
    const optimisticAssistant: ChatMessage = {
      id: `tmp-a-${now}`,
      role: 'assistant',
      model: selectedModel,
      content: '',
      steps: [],
      status: 'running',
      createdAt: now,
    };

    if (overrideText === undefined) {
      setInputText('');
      setImages([]);
    }

    setActiveSession((prev) =>
      prev
        ? { ...prev, messages: [...prev.messages, optimisticUser, optimisticAssistant] }
        : { ...targetSession!, messages: [optimisticUser, optimisticAssistant] },
    );
    setPendingApproval(null);

    const updateLastAssistant = (updater: (m: ChatMessage) => ChatMessage) => {
      setActiveSession((prev) => {
        if (!prev || prev.id !== sid || !prev.messages.length) return prev;
        const copy = [...prev.messages];
        const lastIdx = copy.length - 1;
        if (copy[lastIdx].role !== 'assistant') return prev;
        copy[lastIdx] = updater(copy[lastIdx]);
        return { ...prev, messages: copy };
      });
    };

    try {
      await streamChatTurn(
        sid,
        { content: text, images: imgs, model: selectedModel, permissionMode, cwd },
        (event, data) => {
          if (event === 'turn_start') {
            setActiveRunId(String(data.runId || ''));
            setActiveSession((prev) => {
              if (!prev || prev.id !== sid) return prev;
              const copy = [...prev.messages];
              if (copy.length >= 2) {
                copy[copy.length - 2] = (data.userMessage as ChatMessage) || copy[copy.length - 2];
                copy[copy.length - 1] = {
                  ...copy[copy.length - 1],
                  id: String(data.assistantMessageId || copy[copy.length - 1].id),
                };
              }
              return { ...prev, messages: copy };
            });
            refreshSessions();
          } else if (event === 'thinking_delta') {
            const stepId = String(data.stepId || '');
            const delta = String(data.delta || '');
            updateLastAssistant((m) => {
              const steps = [...(m.steps || [])];
              const idx = steps.findIndex((s) => s.id === stepId);
              if (idx >= 0) steps[idx] = { ...steps[idx], text: (steps[idx].text || '') + delta };
              else steps.push({ id: stepId, type: 'thinking', text: delta, status: 'running', startedAt: Date.now() });
              return { ...m, steps };
            });
            scrollToBottom();
          } else if (event === 'thinking_done') {
            const stepId = String(data.stepId || '');
            const durationMs = Number(data.durationMs || 0);
            updateLastAssistant((m) => ({
              ...m,
              steps: (m.steps || []).map((s) => (s.id === stepId ? { ...s, status: 'done', durationMs } : s)),
            }));
          } else if (event === 'notice') {
            updateLastAssistant((m) => ({ ...m, steps: [...(m.steps || []), data as unknown as TurnStep] }));
          } else if (event === 'text_delta') {
            const delta = String(data.delta || '');
            updateLastAssistant((m) => ({ ...m, content: (m.content || '') + delta }));
            scrollToBottom();
          } else if (event === 'tool_start') {
            const step = data.step as TurnStep;
            updateLastAssistant((m) => ({ ...m, steps: [...(m.steps || []), step] }));
            scrollToBottom();
          } else if (event === 'tool_approval_required') {
            setPendingApproval(data as unknown as PendingApproval);
            scrollToBottom();
          } else if (event === 'tool_approval_resolved') {
            const stepId = String(data.stepId || '');
            const approved = Boolean(data.approved);
            setPendingApproval((cur) => (cur?.stepId === stepId ? null : cur));
            updateLastAssistant((m) => ({
              ...m,
              steps: (m.steps || []).map((s) =>
                s.id === stepId ? { ...s, status: approved ? 'running' : 'denied' } : s,
              ),
            }));
          } else if (event === 'tool_output_delta') {
            const stepId = String(data.stepId || '');
            const delta = String(data.delta || '');
            updateLastAssistant((m) => ({
              ...m,
              steps: (m.steps || []).map((s) => (s.id === stepId ? { ...s, output: (s.output || '') + delta } : s)),
            }));
          } else if (event === 'tool_result') {
            const step = data.step as TurnStep;
            updateLastAssistant((m) => ({
              ...m,
              steps: (m.steps || []).map((s) => (s.id === step.id ? step : s)),
            }));
            scrollToBottom();
          } else if (event === 'session_titled') {
            const title = String(data.title || '');
            if (title) {
              setActiveSession((prev) => (prev && prev.id === sid ? { ...prev, title } : prev));
              setSessions((list) => list.map((item) => (item.id === sid ? { ...item, title } : item)));
              refreshSessions();
            }
          } else if (event === 'turn_complete') {
            const finalMsg = data.message as ChatMessage | undefined;
            if (finalMsg) updateLastAssistant(() => finalMsg);
            setActiveRunId(null);
            setPendingApproval(null);
            setBalanceRefresh((n) => n + 1);
            refreshSessions();
          } else if (event === 'turn_error') {
            const errText = String(data.error || '请求失败');
            const finalMsg = data.message as ChatMessage | undefined;
            if (finalMsg) updateLastAssistant(() => finalMsg);
            else updateLastAssistant((m) => ({ ...m, status: 'failed', error: errText }));
            setActiveRunId(null);
            setPendingApproval(null);
            refreshSessions();
          }
        },
      );
    } catch (e) {
      const errText = e instanceof Error ? e.message : '连接中断，请点击重试';
      updateLastAssistant((m) => ({ ...m, status: 'failed', error: errText }));
      setActiveRunId(null);
      setPendingApproval(null);
    }
  };

  const handleStop = async () => {
    if (activeRunId) await stopRun(activeRunId).catch(() => {});
    setActiveRunId(null);
    setPendingApproval(null);
  };

  const handleApprove = async (runId: string, approvalId: string, approved: boolean) => {
    setPendingApproval(null);
    await approveTool(runId, approvalId, approved).catch(() => {});
  };

  const handleRetryLast = () => {
    if (!activeSession || activeRunId) return;
    const lastUser = [...activeSession.messages].reverse().find((m) => m.role === 'user');
    if (lastUser) sendMessage(lastUser.content, lastUser.images || []);
  };

  const handleExportToDesktop = async () => {
    if (!activeSession) return;
    try {
      const res = await exportSession(activeSession.id, true);
      showToast(res.filePath ? `已保存到当前电脑桌面：${res.filePath}` : '导出成功');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '导出失败');
    }
  };

  const handleSafeExit = () => {
    setConfirmState({
      open: true,
      title: '安全退出并准备拔盘',
      message: '将结束全部运行中的命令并关闭本地服务，确保不占用 U 盘文件句柄。退出后关闭窗口即可安全弹出 U 盘。',
      confirmText: '立即安全退出',
      danger: true,
      onConfirm: async () => {
        try { await shutdownSystem(); } catch { /* ignore */ }
        setExited(true);
        window.setTimeout(() => { try { window.close(); } catch { /* ignore */ } }, 600);
      },
    });
  };

  if (exited) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-border bg-card p-8 text-center space-y-3 shadow-sm">
          <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-status-success-muted text-status-success">
            <Power size={24} />
          </div>
          <h1 className="text-lg font-semibold m-0">已安全退出小张 Agent</h1>
          <p className="text-sm text-muted-foreground m-0">
            本地服务与全部后台子进程已清理完毕，现在可以关闭本窗口并安全弹出 U 盘。
          </p>
        </div>
      </div>
    );
  }

  const cwdLabel = labelForCwd(cwd);
  const currentProvider: 'deepseek' | 'mimo' = selectedModel.toLowerCase().startsWith('mimo') ? 'mimo' : 'deepseek';
  const isEmpty = !activeSession || activeSession.messages.length === 0;
  const cwdMissingOnThisHost = Boolean(
    activeSession?.cwdInfo && !activeSession.cwdInfo.isWorkspace && !activeSession.cwdInfo.exists,
  );

  const openFolderDialog = (createMode = false) => {
    setFolderCreateMode(createMode);
    setFolderOpen(true);
  };

  const composerElement = (centered: boolean) => (
    <Composer
      value={inputText}
      onChange={setInputText}
      images={images}
      onImagesChange={setImages}
      models={config?.models || []}
      selectedModel={selectedModel}
      onSelectModel={handleModelChange}
      permissionMode={permissionMode}
      onSelectPermission={handlePermChange}
      cwd={cwd}
      cwdLabel={cwdLabel}
      quickLinks={quickLinks}
      onSelectCwd={handleCwdChange}
      onOpenFolderPicker={() => openFolderDialog(false)}
      onOpenNewFolder={() => openFolderDialog(true)}
      onOpenExplorer={() => openInExplorer(cwd).catch((e) => showToast(e instanceof Error ? e.message : '打开失败'))}
      isRunning={Boolean(activeRunId)}
      centered={centered}
      focusKey={activeSession?.id || 'home'}
      footerSlot={
        <BalanceBar
          provider={currentProvider}
          sessionId={activeSession?.id || null}
          refreshSignal={balanceRefresh}
          centered={centered}
        />
      }
      onSend={() => sendMessage()}
      onStop={handleStop}
    />
  );

  return (
    <TooltipProvider delayDuration={300}>
      {/* Aqua 透明玻璃流体 / 壁纸 / 粒子鲸鱼背景层（适配自 DSH-Transparent-UI-Plugin） */}
      <AquaBackdrop settings={aquaSettings} isDark={isDark} />

      {/* CodePilot 外层壳：极简 44px TopBar + 悬浮圆角 Sidebar & Main 卡片 */}
      <div className="flex h-full w-full flex-col overflow-hidden px-2 pb-2">
        {/* 顶部 44px UnifiedTopBar */}
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 px-1.5 select-none">
          <div className="flex items-center gap-2 min-w-0">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-xl text-muted-foreground hover:text-foreground cursor-pointer"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? '收起侧栏' : '展开侧栏'}
            >
              <SidebarSimple size={17} />
            </Button>

            {!isEmpty && (
              <span className="truncate text-[13.5px] font-medium text-foreground">
                {activeSession?.title || '新对话'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {config?.hostName && (
              <span className="hidden md:inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] text-muted-foreground">
                <Laptop size={13} />
                <span>{config.hostName}</span>
              </span>
            )}

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground cursor-pointer"
              onClick={() => updateAquaSettings({ enabled: !aquaSettings.enabled })}
              title={aquaSettings.enabled ? '关闭 Aqua 透明玻璃主题（还原纯净界面）' : '开启 Aqua 透明玻璃主题'}
              aria-label={aquaSettings.enabled ? '关闭 Aqua 透明玻璃主题' : '开启 Aqua 透明玻璃主题'}
            >
              <Drop size={15} weight={aquaSettings.enabled ? 'fill' : 'regular'} />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground cursor-pointer"
              onClick={handleToggleQuickTheme}
              title={isDark ? '切换到浅色模式' : '切换到深色模式'}
              aria-label={isDark ? '切换到浅色模式' : '切换到深色模式'}
            >
              {isDark ? <Sun size={15} /> : <Moon size={15} />}
            </Button>

            {!isEmpty && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="h-7 rounded-lg px-2.5 text-xs cursor-pointer"
                onClick={handleExportToDesktop}
                title="把本次排查步骤和结论保存为 Markdown 到当前电脑桌面"
              >
                <DownloadSimple size={13} />
                <span className="hidden sm:inline">存到桌面</span>
              </Button>
            )}
          </div>
        </header>

        {/* 主体行：悬浮圆角侧栏 + 可拖拽分隔槽 + 悬浮圆角主画布 */}
        <div className="flex min-h-0 flex-1 items-stretch">
          {sidebarOpen && (
            <>
              <CardFrame kind="sidebar" width={sidebarWidth}>
                <CardSurface kind="sidebar" variant="chat-list">
                  <Sidebar
                    sessions={sessions}
                    activeSessionId={activeSession?.id || null}
                    runningSessionId={activeRunId ? activeSession?.id || null : null}
                    currentHostName={config?.hostName || ''}
                    privacyMode={privacyMode}
                    onTogglePrivacy={() => setPrivacyMode((v) => !v)}
                    onOpenSearch={() => setSearchOpen(true)}
                    onNewChat={handleNewChat}
                    onSelectSession={handleSelectSession}
                    onRenameSession={handleRenameSession}
                    onDeleteSession={handleDeleteSession}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onSafeExit={handleSafeExit}
                    needsKeyWarning={Boolean(config && !config.deepseekKeySet && !config.mimoKeySet)}
                  />
                </CardSurface>
              </CardFrame>

              <ResizeGutter
                onResize={(delta) => setSidebarWidth((w) => Math.max(196, Math.min(310, w + delta)))}
                onReset={() => setSidebarWidth(232)}
                ariaLabel="调整侧栏宽度"
              />
            </>
          )}

          {/* 主对话圆角卡片 */}
          <CardFrame kind="main">
            <CardSurface kind="main">
              {cwdMissingOnThisHost && (
                <div className="flex items-center justify-between gap-2 border-b border-status-warning-border bg-status-warning-muted px-4 py-2 text-xs text-status-warning-foreground">
                  <div className="flex items-center gap-2 min-w-0">
                    <Warning size={15} className="shrink-0" />
                    <span className="truncate">
                      原目录 <code>{activeSession?.cwdInfo?.originalPath}</code> 在当前电脑不存在，已回退至「U盘工作区」。
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="shrink-0 cursor-pointer"
                    onClick={() => openFolderDialog(false)}
                  >
                    重选目录
                  </Button>
                </div>
              )}

              {isEmpty ? (
                <EmptyHome
                  config={config}
                  cwdLabel={cwdLabel}
                  composerSlot={composerElement(true)}
                  onQuickCheckup={() =>
                    sendMessage(
                      '请帮我体检一下这台电脑的基础环境（系统版本、磁盘剩余空间、网络和已安装的常用工具），用简明清单汇总给我。',
                      [],
                    )
                  }
                  onOpenFolderPicker={() => openFolderDialog(false)}
                  onOpenSettings={() => setSettingsOpen(true)}
                  onImportLegacy={handleImportLegacy}
                />
              ) : (
                <>
                  <div className="relative flex-1 min-h-0 flex flex-col">
                    <div
                      ref={scrollRef}
                      onScroll={(e) => {
                        const el = e.currentTarget;
                        const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
                        setShowScrollDown(dist > 140);
                      }}
                      className="flex-1 overflow-y-auto"
                    >
                      <MessageList
                        messages={activeSession!.messages}
                        models={config?.models || []}
                        activeRunId={activeRunId}
                        onRetryLast={handleRetryLast}
                      />
                    </div>

                    {/* 长对话回到底部柔和悬浮按钮 */}
                    {showScrollDown && (
                      <button
                        type="button"
                        aria-label="回到底部"
                        title="回到底部"
                        onClick={() => {
                          const el = scrollRef.current;
                          if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
                        }}
                        className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1 rounded-full border border-border bg-background/95 px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground shadow-sm backdrop-blur-xs transition-all cursor-pointer"
                      >
                        <ArrowDown size={13} />
                        <span>回到底部</span>
                      </button>
                    )}
                  </div>

                  {/* 权限询问卡：固定停靠在底部输入框正上方（对标 CodePilot） */}
                  <PermissionPrompt
                    pendingApproval={pendingApproval}
                    onApprove={handleApprove}
                  />

                  {composerElement(false)}
                </>
              )}
            </CardSurface>
          </CardFrame>
        </div>
      </div>

      {/* 轻提示 Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-full border border-border bg-foreground px-4 py-1.5 text-xs text-background shadow-lg">
          {toast}
        </div>
      )}

      {/* 弹窗集合（全部采用 CodePilot Radix Dialog / AlertDialog） */}
      <GlobalSearchDialog
        open={searchOpen}
        currentHostName={config?.hostName || ''}
        onOpenChange={setSearchOpen}
        onSelectSession={handleSelectSession}
      />

      <SettingsDialog
        open={settingsOpen}
        config={config}
        onConfigUpdated={(next) => {
          setConfig(next);
          setBalanceRefresh((n) => n + 1);
          if (!activeSession) {
            setSelectedModel(next.defaultModel);
            setPermissionMode(next.defaultPermissionMode);
          }
        }}
        onClose={() => setSettingsOpen(false)}
      />

      <FolderPickerDialog
        open={folderOpen}
        currentCwd={cwd}
        initialCreateMode={folderCreateMode}
        onSelect={handleCwdChange}
        onClose={() => { setFolderOpen(false); setFolderCreateMode(false); }}
      />

      <AlertDialog
        open={confirmState.open}
        onOpenChange={(o) => setConfirmState((s) => ({ ...s, open: o }))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmState.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmState.message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant={confirmState.danger ? 'destructive' : 'default'}
              onClick={() => {
                confirmState.onConfirm();
                setConfirmState((s) => ({ ...s, open: false }));
              }}
            >
              {confirmState.confirmText || '确定'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  );
}
