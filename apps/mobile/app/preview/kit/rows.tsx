import { ApiProvider, useNotificationAction } from "@agenteschat/client";
import { isAppLocale } from "@agenteschat/i18n/locale";
import { QueryClientProvider } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { type ComponentRef, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActivityRow } from "@/features/activity/ActivityScreen";
import { WorkspaceRowData } from "@/features/chat/row-data";
import { ConversationItem } from "@/features/chats/ConversationRowView";
import { silentApi } from "@/features/preview/me-stand-in";
import { PREVIEW_CHATS, PREVIEW_INBOX, rowsStandInCache } from "@/features/preview/rows-stand-in";
import { useTour } from "@/features/preview/tour";
import { type SearchWords, useSearchModel } from "@/features/search/model";
import { SearchBody } from "@/features/search/SearchBody";
import { Face } from "@/features/shared/Face";
import { ActionList, PushedHeader } from "@/features/shared/parts";
import { i18n, setLocale } from "@/providers/i18n";
import { useOrgId } from "@/providers/org";
import { Card, Count, GroupedList, GroupedRow, LIST_AVATAR, ListRow, Row, SCREEN_X, SectionHeader, Text } from "@/ui";
import { TextScaleProvider } from "@/ui/text-scale";
import { useTheme } from "@/ui/theme";
import { APP_TEXT_SCALE, type AppTextSize } from "@/ui/type-scale";

/**
 * How long each part stays in view: the pictures' script waits 1.5 s after a step, then takes one, and on a busy runner
 * a picture took seconds (4 s apart, the script missed most steps), as You's preview found.
 */
const STEP_MS = 9000;
/** When the walk starts, once the page has drawn its lists. */
const WALK_FROM_MS = 3500;

/** The page's parts, in order: each step brings one to the top. */
const PARTS = ["rows-search", "rows-chats", "rows-inbox", "rows-kit", "rows-settings"] as const;
type Part = (typeof PARTS)[number];

/**
 * Measuring builds only: the rows the app draws beside a face, with one to four lines of words, each list as its screen
 * draws it: the search's empty state with the places I was ("Onde você esteve", `SearchBody`), Conversas' rows
 * (`ConversationItem`), the inbox's (`ActivityRow`) and the kit's row (`ListRow`) with its dot and its chevron. On
 * stand-in agents, people and conversations (`rows-stand-in`); nothing reaches the server: the page has a cache of its
 * own and an API that never answers. It walks itself (`useTour`): a step per list, each scrolled to the top.
 * `?lang=en` draws it in another of the app's languages (Portuguese by default: the stand-in words are); `?text=xl`
 * at another of the person's text sizes (`APP_TEXT_SCALE`).
 */
export default function PreviewKitRows() {
  const params = useLocalSearchParams<{ lang?: string; text?: string }>();
  const text: AppTextSize = params.text && params.text in APP_TEXT_SCALE ? (params.text as AppTextSize) : "md";
  const [cache] = useState(rowsStandInCache);
  const [api] = useState(silentApi);
  const lang = params.lang ?? "pt-BR";
  useEffect(() => {
    const before = i18n.language;
    if (!isAppLocale(lang) || lang === before) return;
    setLocale(lang);
    return () => {
      if (isAppLocale(before)) setLocale(before);
    };
  }, [lang]);
  useEffect(() => () => cache.clear(), [cache]);
  return (
    <QueryClientProvider client={cache}>
      <ApiProvider client={api}>
        <WorkspaceRowData>
          <TextScaleProvider size={text}>
            <Rows />
          </TextScaleProvider>
        </WorkspaceRowData>
      </ApiProvider>
    </QueryClientProvider>
  );
}

function Rows() {
  const { colors } = useTheme();
  const headerHeight = useHeaderHeight();
  const safe = useSafeAreaInsets();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  // Where each part starts in the page: a step scrolls it to where the first one stands, under the bar.
  const tops = useRef(new Map<Part, number>());
  const toTop = (part: Part) => {
    const at = tops.current.get(part);
    const first = tops.current.get(PARTS[0]);
    if (at !== undefined && first !== undefined)
      scroll.current?.scrollTo({ y: Math.max(0, at - first), animated: false });
  };
  useTour(
    [...PARTS.map((name) => ({ name, ms: STEP_MS, run: () => toTop(name) })), { name: "done", ms: 0 }],
    WALK_FROM_MS,
  );
  const part = (name: Part, children: ReactNode) => (
    <View
      onLayout={(e) => {
        tops.current.set(name, e.nativeEvent.layout.y);
      }}
    >
      {children}
    </View>
  );
  return (
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      <PushedHeader title="Linhas" />
      <ScrollView
        ref={scroll}
        style={styles.fill}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: safe.bottom + 400 }}
      >
        {part("rows-search", <EmptySearch />)}
        {part("rows-chats", <Chats />)}
        {part("rows-inbox", <Inbox />)}
        {part("rows-kit", <KitRows />)}
        {part("rows-settings", <OtherRows />)}
      </ScrollView>
    </View>
  );
}

/** The search with nothing typed, as the bar's search shows it under its field: the filters and the places I was. */
function EmptySearch() {
  const words = useMemo<SearchWords>(
    () => ({ q: "", setQ: () => {}, searching: true, setSearching: () => {}, focus: () => {}, blur: () => {} }),
    [],
  );
  return <SearchBody model={useSearchModel(words)} />;
}

/** Conversas' rows: two lines (a DM, a channel), three with where it lives over the line (a thread, a mission). */
function Chats() {
  return (
    <>
      <SectionHeader title="Conversas" />
      {PREVIEW_CHATS.map((c, i) => (
        <ConversationItem key={c.row.key} row={c.row} facts={c.facts} divider={i > 0} fresh={Boolean(c.fresh)} />
      ))}
    </>
  );
}

/** The inbox's rows, as its day lists them: one line, two, three, and the workspace's restriction whole under its title. */
function Inbox() {
  const act = useNotificationAction(useOrgId()).mutate;
  return (
    <>
      <SectionHeader title="Caixa de entrada · Hoje" />
      {PREVIEW_INBOX.map((n, i) => (
        <ActivityRow key={n.id} item={n} divider={i > 0} href={null} busy={false} act={act} warm={() => {}} />
      ))}
    </>
  );
}

/** The kit's row with one to four lines, each with the time, the unread dot and the chevron at its end. */
function KitRows() {
  const face = (id: string) => <Face who={{ type: "agent", id }} size={LIST_AVATAR} live={false} />;
  return (
    <>
      <SectionHeader title="ListRow · 1 a 4 linhas" />
      <ListRow leading={face("preview-agent-leo")} title="Leo" time="9:41" dot unread chevron onPress={() => {}} />
      <ListRow
        divider
        leading={face("preview-agent-atlas")}
        title="Atlas"
        time="9:12"
        sub="Subi o relatório da semana no Drive."
        subLines={1}
        dot
        chevron
        onPress={() => {}}
      />
      <ListRow
        divider
        leading={face("preview-agent-nina")}
        title="Nina"
        time="Ontem"
        over={
          <Text variant="footnote" tone="faint" numberOfLines={1}>
            Mensagem direta · Você escreveu há 34 min
          </Text>
        }
        sub="Nina: Deixei o texto da campanha pronto para revisão."
        subLines={1}
        trailing={<Count value={3} max={99} inverted />}
        dot
        unread
        chevron
        onPress={() => {}}
      />
      <ListRow
        divider
        leading={face("preview-agent-leo")}
        title="Leo"
        time="Seg"
        sub="Separei as contas do mês por categoria, marquei as que vencem esta semana e deixei um resumo com o que dá para cortar no próximo mês."
        subLines={3}
        dot
        chevron
        onPress={() => {}}
      />
    </>
  );
}

/**
 * The app's other rows beside a face, an icon or a tile, with one line or more: a grouped list's (a setting with its
 * small line and its switch, a person with their address, a label that wraps), a sheet's actions (an agent and what it
 * does, an action whose name wraps) and a card's row with its subtitle.
 */
function OtherRows() {
  return (
    <>
      <SectionHeader title="Ajustes, pessoas e ações" />
      <View style={styles.inset}>
        <GroupedList>
          <GroupedRow icon="bell" label="Notificações" value="Todas" chevron onPress={() => {}} />
          <GroupedRow
            icon="moon"
            label="Tema automático"
            sub="Segue o claro e o escuro do celular"
            toggle
            onPress={() => {}}
          />
          <GroupedRow
            leading={<Face who={{ type: "person", id: "preview-person" }} size={30} live={false} />}
            label="Bia"
            sub="bia@example.com"
            more
            onPress={() => {}}
          />
          <GroupedRow
            icon="globe"
            label="Mostrar as conversas de todos os setores na lista de Conversas"
            labelLines={2}
            chevron
            onPress={() => {}}
          />
          <GroupedRow
            icon="shield"
            label="Aprovações"
            sub="Os agentes pedem a sua aprovação antes de publicar, apagar ou gastar acima do limite do mês."
            subLines={3}
            chevron
            onPress={() => {}}
          />
        </GroupedList>
      </View>
      <View style={styles.inset}>
        <ActionList
          items={[
            { key: "copy", icon: "copy", label: "Copiar link", onPress: () => {} },
            {
              key: "atlas",
              leading: <Face who={{ type: "agent", id: "preview-agent-atlas" }} size={32} live={false} />,
              avatar: true,
              label: "Atlas",
              hint: "Analista de vendas",
              oneLine: true,
              onPress: () => {},
            },
            {
              key: "long",
              icon: "chat",
              label: "Mandar a conversa inteira para outra pessoa do workspace",
              onPress: () => {},
            },
          ]}
        />
      </View>
      <View style={styles.inset}>
        <Card>
          <Row
            leading={<Face who={{ type: "agent", id: "preview-agent-leo" }} size={36} live={false} />}
            title="Leo"
            subtitle="Finanças da casa"
            meta={
              <Text variant="footnote" tone="faint">
                9:41
              </Text>
            }
            chevron
            onPress={() => {}}
          />
        </Card>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  inset: { paddingHorizontal: SCREEN_X, paddingBottom: 16 },
});
