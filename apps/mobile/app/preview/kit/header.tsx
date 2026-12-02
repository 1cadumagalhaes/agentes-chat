import type { ComputerQueue, LiveConsult, LiveRun, ManagedTask, QueueWaiting } from "@agenteschat/client";
import { queueButtonText } from "@agenteschat/client/lib/computer-queue";
import { useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { type ComponentRef, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Text as RNText, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type BarThing, barLayout, isBarVariant } from "@/features/chat/bar-layout";
import { centredRoom, pillRoom } from "@/features/chat/pill-room";
import { createValueStore } from "@/features/chat/screen/hooks";
import { DmPill } from "@/features/chat/screen/pills";
import { useTour } from "@/features/preview/tour";
import { DmQueueButton } from "@/features/queue/QueueSheet";
import { PushedHeader } from "@/features/shared/parts";
import { AgentTasksButton } from "@/features/task-manager/AgentTasksButton";
import type { AgentTaskView } from "@/features/task-manager/logic";
import { needsHeaderBlur } from "@/lib/nav";
import { logPerf } from "@/lib/perf-bench";
import { type HeaderAction, type HeaderMenuItem, SCREEN_X } from "@/ui";
import { useTheme } from "@/ui/theme";

/** iOS 26's glass bar (the pill's room on iOS before it keeps its own numbers). */
const LIQUID = Platform.OS === "ios" && !needsHeaderBlur(Platform.OS, Platform.Version);

/** The stand-in agent and its DM: the kit's own stand-in name, no directory row (its face's default look). */
const AGENT = "preview-agent";
const CHANNEL = "preview-dm";
const NO_RUNS: LiveRun[] = [];
const NO_CONSULTS: LiveConsult[] = [];
const BUBBLES = ["Bom dia! O relatório de vendas está no Drive.", "Quer que eu mande para o time?"];
const noop = () => {};
const round1 = (n: number) => Math.round(n * 10) / 10;

/** What the agent has at one step of the walk. */
interface Stage {
  /** Its tasks, here and elsewhere. */
  tasks: number;
  /** How many of them work now. */
  working: number;
  /** How many wait on the reader. */
  you: number;
  /** Turns waiting for its computer. */
  queue: number;
  /** It works in this conversation (a run here). */
  here: boolean;
  /** A long name and a long line. */
  long: boolean;
  /** Reading far up the conversation: the pill closes to the face. */
  far: boolean;
}

const REST: Stage = { tasks: 4, working: 0, you: 0, queue: 0, here: false, long: false, far: false };

/** The walk, each step from `REST`; a picture is taken after each. */
const WALK: [string, Partial<Stage>][] = [
  // Four tasks in line, the computer free.
  ["rest", {}],
  // One of them runs elsewhere: the rings on the face (today: the tasks' mark turns to them).
  ["working", { working: 1 }],
  // It runs here: the pill takes its whole slot, the sky sweeps, the line says the step.
  ["here", { working: 1, here: true }],
  // One waits on the reader: the count turns amber.
  ["you", { you: 1 }],
  // No tasks, three turns waiting for the computer.
  ["queue", { tasks: 0, queue: 3 }],
  // How each slot cuts a long name and line.
  ["long", { long: true }],
  // The pill closed to its face while a task runs: the rings in the circle, still in the middle.
  ["far", { far: true, working: 1 }],
];

/**
 * Measuring builds only: an agent's DM bar laid out one way (`?v=today|two|split|menu`, `barLayout`), with the real
 * pill, the real header options and the system's own items, over a ruler at the screen's middle. Opened from the kit's
 * root (`preview/kit?header=<v>`) so it has the system's back button. It walks the agent through its states and, after
 * each, measures where the pill's slot stands (the note at the foot and `[perf] headerCentre`): Δ is its middle less
 * the screen's, 0 when the bar centres it.
 */
export default function PreviewKitHeader() {
  const params = useLocalSearchParams<{ v?: string }>();
  const v = isBarVariant(params.v) ? params.v : "menu";
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const [stage, setStage] = useState<Stage>(REST);
  const step = useTour([
    ...WALK.map(([name, change]) => ({ name, ms: 3000, run: () => setStage({ ...REST, ...change }) })),
    { name: "done", ms: 0 },
  ]);
  const [far] = useState(() => createValueStore(false));
  useEffect(() => {
    far.set(stage.far);
  }, [far, stage.far]);

  // Where the agent's things stand, as the conversation's bar would lay them out.
  const barWidth = width - inset.left - inset.right;
  const bar = barLayout(
    v,
    { tasks: stage.tasks, working: stage.working, you: stage.you, queue: stage.queue, computer: true },
    barWidth,
    LIQUID,
  );

  // The stand-ins: the tasks, the computer's line, a run here.
  const view = useMemo<AgentTaskView | null>(
    () =>
      stage.tasks > 0
        ? {
            rows: Array.from({ length: stage.tasks }, () => ({ task: {} as ManagedTask, here: false })),
            working: stage.working,
            waiting: stage.you,
            you: stage.you,
            stoppable: [],
          }
        : null,
    [stage.tasks, stage.working, stage.you],
  );
  const queue = useMemo<ComputerQueue | null>(
    () =>
      stage.queue > 0
        ? {
            machineId: "preview-computer",
            name: "Computador",
            working: [],
            waiting: Array.from({ length: stage.queue }, () => ({}) as QueueWaiting),
          }
        : null,
    [stage.queue],
  );
  const runs = useMemo<LiveRun[]>(
    () =>
      stage.here
        ? [{ runId: "preview-run", agentId: AGENT, channelId: CHANNEL, threadId: "", status: "running" }]
        : NO_RUNS,
    [stage.here],
  );

  // The words: the agent's, the tasks' and the computer's (a menu row's second line, what a screen reader says).
  const name = stage.long ? "Assistente de Vendas" : "Atlas";
  const roleLine = stage.long ? "Fora do expediente · volta seg às 9h" : "Fora do expediente";
  const later = Math.max(0, stage.tasks - stage.working - stage.you);
  const tasksWords = [
    stage.you > 0 ? t("taskManager.waiting", { count: stage.you }) : null,
    stage.working > 0 ? t("taskManager.working", { count: stage.working }) : null,
    later > 0 ? t("queue.fan.inLine", { count: later }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const tasksSaid = [
    t("taskManager.strip.tasks", { name, count: stage.tasks }),
    stage.you > 0 ? t("taskManager.waiting", { count: stage.you }) : null,
  ]
    .filter(Boolean)
    .join(", ");
  const computerLabel = t("agentComputer.button");
  const computerWords =
    stage.queue > 0
      ? `${stage.queue} esperando`
      : stage.working > 0 || stage.here
        ? t("taskManager.state.working")
        : t("taskManager.free");
  const moreLabel = t("mobile.chat.options");

  // The bar's items. Today's are the app's as they are: the computer and "…" plain, "…" opening the app's sheet.
  const today = v === "today";
  const item = (thing: BarThing): HeaderAction =>
    thing === "tasks"
      ? {
          id: "tasks",
          icon: "list",
          sf: "checklist",
          label: "Tarefas",
          accessibilityLabel: tasksSaid,
          // How many wait on you, in amber; else every task, in ink. Never red: red is unread.
          badge: stage.you > 0 ? { count: stage.you, tone: "amber" } : { count: stage.tasks },
          onPress: noop,
        }
      : today
        ? { icon: "laptop", sf: "laptopcomputer", label: computerLabel, onPress: noop }
        : {
            id: "computer",
            icon: "laptop",
            sf: "laptopcomputer",
            label: computerLabel,
            accessibilityLabel: queueButtonText(t, queue),
            ...(stage.queue > 0 ? { badge: { count: stage.queue } } : {}),
            onPress: noop,
          };
  // "…" as the system's menu: what left the bar first, then the conversation's options.
  const row = (thing: BarThing): HeaderMenuItem =>
    thing === "tasks"
      ? { label: "Tarefas", icon: "list", sf: "checklist", sub: tasksWords, section: "work", onPress: noop }
      : {
          label: computerLabel,
          icon: "laptop",
          sf: "laptopcomputer",
          sub: computerWords,
          section: "work",
          onPress: noop,
        };
  const options: HeaderMenuItem[] = [
    { label: t("searchPage.searchHere"), icon: "search", sf: "magnifyingglass", section: "options", onPress: noop },
    {
      label: t("mobile.pins.title"),
      icon: "pin",
      sf: "pin",
      sub: t("mobile.pins.none"),
      section: "options",
      onPress: noop,
    },
    {
      label: t("settings.account.chat.wallpaper.title"),
      icon: "image",
      sf: "photo",
      sub: t("settings.account.chat.wallpaper.sameShort"),
      section: "options",
      onPress: noop,
    },
    { label: t("mobile.chat.profile"), icon: "person", sf: "person.crop.circle", section: "options", onPress: noop },
  ];
  const more: HeaderAction = today
    ? { icon: "more", sf: "ellipsis", label: moreLabel, onPress: noop }
    : {
        id: "more",
        icon: "more",
        sf: "ellipsis",
        label: moreLabel,
        // What waits on you, in amber, while the tasks are in its menu.
        ...(bar.moreBadge > 0
          ? {
              badge: { count: bar.moreBadge, tone: "amber" as const },
              accessibilityLabel: `${moreLabel}, ${t("taskManager.waiting", { count: bar.moreBadge })}`,
            }
          : {}),
        menu: [...bar.menu.map(row), ...options],
        onPress: noop,
      };
  const actions = [...bar.right.map(item), more];
  const leading = bar.leading.map(item);

  // Today's drawn views first in the right group, measured: the pill's room gives up their width (`pillRoom`).
  const [leadWidth, setLeadWidth] = useState(0);
  const lead = bar.lead.length ? (
    <View style={styles.barLead} onLayout={(e) => setLeadWidth(Math.round(e.nativeEvent.layout.width))}>
      {bar.lead.includes("tasks") && view ? <AgentTasksButton agentId={AGENT} view={view} onPress={noop} /> : null}
      {bar.lead.includes("queue") && queue ? <DmQueueButton agentId={AGENT} queue={queue} onPress={noop} /> : null}
    </View>
  ) : undefined;
  const leadRoom = bar.lead.length ? leadWidth : 0;

  // The pill's slot: centred between the sides, or today's room beside the buttons.
  const sideLeft = bar.sides?.left ?? 0;
  const sideRight = bar.sides?.right ?? 0;
  const sides = useMemo(() => (sideLeft > 0 ? { left: sideLeft, right: sideRight } : undefined), [sideLeft, sideRight]);
  const room = sides
    ? centredRoom(barWidth, sides.left, sides.right, LIQUID)
    : pillRoom(width, bar.extraActions, leadRoom, LIQUID);
  const orbit = today ? undefined : bar.orbit;
  const extraActions = bar.extraActions;
  const holdHint = t("mobile.chat.switchHint");
  const probe = useRef<ComponentRef<typeof View>>(null);
  const pill = useMemo(
    () => (
      // The probe: as wide as the pill's slot, the pill in its middle.
      <View ref={probe} collapsable={false}>
        <DmPill
          name={name}
          withType="agent"
          withId={AGENT}
          agentId={AGENT}
          says
          roleLine={roleLine}
          runs={runs}
          consults={NO_CONSULTS}
          consultData={undefined}
          color="sky"
          far={far}
          quietBelow
          extraActions={extraActions}
          leadRoom={leadRoom}
          sides={sides}
          orbit={orbit}
          inView
          onPress={noop}
          onHold={noop}
          holdHint={holdHint}
        />
      </View>
    ),
    [name, roleLine, runs, far, extraActions, leadRoom, sides, orbit, holdHint],
  );

  // Where the slot stands once the bar has laid it out: its middle less the screen's.
  const [seen, setSeen] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      probe.current?.measureInWindow((x, _y, slot) => {
        const delta = round1(x + slot / 2 - width / 2);
        setSeen(`slot ${round1(slot)} · Δ ${delta}`);
        logPerf("headerCentre", { v, step, width, x: round1(x), slot: round1(slot), delta, room });
      });
    }, 700);
    return () => clearTimeout(timer);
  }, [v, step, width, room]);

  return (
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      <PushedHeader
        title={pill}
        plate
        solid={false}
        actions={actions}
        lead={lead}
        leading={leading.length ? leading : undefined}
      />
      <View style={[styles.messages, { paddingTop: headerHeight + 28 }]}>
        {BUBBLES.map((line) => (
          <View key={line} style={[styles.bubble, { backgroundColor: colors.plate }]}>
            <RNText style={{ color: colors.ink, fontSize: 16 }}>{line}</RNText>
          </View>
        ))}
      </View>
      {/* The screen's middle, from its top to just under the bar: where the pill's middle should stand. */}
      <View pointerEvents="none" style={[styles.ruler, { left: width / 2 - 0.5, height: headerHeight + 12 }]} />
      <View pointerEvents="none" style={[styles.note, { bottom: inset.bottom + 8 }]}>
        <RNText allowFontScaling={false} style={styles.words}>
          {`${v} · ${step} · ${seen}`}
        </RNText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  messages: { gap: 8, paddingHorizontal: SCREEN_X },
  bubble: { alignSelf: "flex-start", borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, maxWidth: "80%" },
  barLead: { flexDirection: "row", alignItems: "center" },
  ruler: { position: "absolute", top: 0, width: 1, backgroundColor: "#ff2d95" },
  note: { position: "absolute", left: 16, right: 16, alignItems: "center" },
  words: { fontSize: 11, color: "#000000", backgroundColor: "#ffe14d", paddingHorizontal: 4 },
});
