import { Box } from "@/components/ui/box";
import Placeholder from "@/components/common/Placeholder";
import { Button, ButtonText } from "@/components/ui/button";
import { HStack } from "@/components/ui/hstack";
import { Input, InputField } from "@/components/ui/input";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { Smstat, type SmsMessage } from "@/src/api/types/sms";
import {
  formatClockTime,
  formatDayLabel,
  formatFullDateTime,
} from "@/src/api/utils/date";
import { useAllSms } from "@/src/hooks/useAllSms";
import { useAppColors } from "@/src/hooks/useAppColors";
import { openSaveContact, useContactName } from "@/src/hooks/useContactNames";
import { useMarkRead, useSendSms } from "@/src/hooks/useSmsActions";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import {
  CheckCheck,
  CloudCheck,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Circle,
  CircleCheck,
  List,
  Search,
  Trash2,
  UserPlus,
  X,
} from "@/components/icons";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  RefreshControl,
} from "react-native";
import Composer from "./Composer";
import HighlightedText from "./HighlightedText";
import MessageActions from "./MessageActions";
import {
  RemovalDialog,
  useCanLeaveMifi,
  type RemovalRequest,
} from "./RemovalActions";
import SenderAvatar from "./SenderAvatar";
import { PLACE_LABEL, PlaceMarks, usePlaceOf, type Place } from "./StoredIn";
import {
  canReply,
  deliveryByMessage,
  isOutgoing,
  messageKey,
  searchMessages,
  threadMessages,
  type Delivery,
} from "./threads";

/** Same-side messages closer together than this read as one burst. */
const GROUP_GAP_MS = 5 * 60_000;

const FLASH_MS = 2_500;
/** Keeps the message before an opened search result in view. */
const OPEN_AT_OFFSET = -120;

interface MessageItem {
  type: "message";
  key: string;
  message: SmsMessage;
  outgoing: boolean;
  /** Follows a same-side message within GROUP_GAP_MS. */
  grouped: boolean;
  status: string | null;
  failed: boolean;
}

type ThreadItem = { type: "day"; key: string; label: string } | MessageItem;

function buildItems(
  messages: SmsMessage[],
  delivery: Map<string, Delivery>,
): ThreadItem[] {
  const items: ThreadItem[] = [];
  let lastOutgoing = -1;
  messages.forEach((m, i) => {
    if (isOutgoing(m)) lastOutgoing = i;
  });
  let previous: SmsMessage | null = null;
  let previousDay: string | null = null;
  for (const [position, message] of messages.entries()) {
    const day = new Date(message.time).toDateString();
    const newDay = day !== previousDay;
    if (newDay) {
      items.push({
        type: "day",
        key: `day-${day}`,
        label: formatDayLabel(message.time),
      });
    }
    const key = messageKey(message);
    const outgoing = isOutgoing(message);
    const gap = previous === null ? Infinity : message.time - previous.time;
    const status = statusLabel(
      message,
      delivery.get(key),
      position === lastOutgoing,
    );
    items.push({
      type: "message",
      key,
      message,
      outgoing,
      grouped:
        !newDay &&
        previous !== null &&
        isOutgoing(previous) === outgoing &&
        gap < GROUP_GAP_MS,
      status,
      failed:
        message.Smstat === Smstat.SEND_FAILED ||
        delivery.get(key) === "undelivered",
    });
    previous = message;
    previousDay = day;
  }
  return items;
}

function indexOfMessage(items: ThreadItem[], key: string | undefined): number {
  return items.findIndex(
    (item) => item.type === "message" && messageKey(item.message) === key,
  );
}

function buildResults(items: ThreadItem[], matches: SmsMessage[]) {
  const keys = new Set(matches.map(messageKey));
  const results: ThreadItem[] = [];
  let previousDay: string | null = null;
  for (const item of [...items].reverse()) {
    if (item.type !== "message" || !keys.has(messageKey(item.message))) {
      continue;
    }
    const { time } = item.message;
    const day = new Date(time).toDateString();
    if (day !== previousDay) {
      results.push({
        type: "day",
        key: `day-${day}`,
        label: formatDayLabel(time),
      });
    }
    results.push({ ...item, grouped: false });
    previousDay = day;
  }
  return results;
}

function statusLabel(
  message: SmsMessage,
  delivery: Delivery | undefined,
  latest: boolean,
): string | null {
  if (message.Smstat === Smstat.PENDING) return "Sending…";
  if (message.Smstat === Smstat.SEND_FAILED) return "Not sent";
  if (delivery === "undelivered") return "Not delivered";
  if (delivery === "delivered" && latest) return "Delivered";
  return null;
}

function DaySeparator({ label }: { label: string }) {
  return (
    <HStack className="justify-center pt-6 pb-1">
      <Text className="rounded-full bg-card px-3 py-1 text-xs text-muted-foreground">
        {label}
      </Text>
    </HStack>
  );
}

const MessageBubble = memo(function MessageBubble({
  item,
  place,
  query,
  focused,
  selecting,
  selected,
  onOpen,
  onLongPress,
  onToggle,
}: {
  item: MessageItem;
  place: Place | null;
  query: string;
  focused: boolean;
  selecting: boolean;
  selected: boolean;
  onOpen?: (message: SmsMessage) => void;
  onLongPress: (message: SmsMessage) => void;
  onToggle: (message: SmsMessage) => void;
}) {
  const colors = useAppColors();
  const { message, outgoing, grouped, status, failed } = item;
  const content = message.Content.trim();

  const bubble = (
    <VStack
      className={`${selecting ? "flex-1 " : ""}${outgoing ? "items-end" : "items-start"}`}
    >
      <Pressable
        onPress={
          selecting
            ? () => onToggle(message)
            : onOpen && (() => onOpen(message))
        }
        onLongPress={() =>
          selecting ? onToggle(message) : onLongPress(message)
        }
        accessibilityState={selecting ? { selected } : undefined}
        accessibilityHint={
          selecting
            ? "Tap to select"
            : `${onOpen ? "Tap to show in the conversation. " : ""}Long press for copy, select, remove and delete`
        }
        accessibilityLabel={`${outgoing ? "Sent" : "Received"} ${formatFullDateTime(message.time)}: ${content || "message still arriving"}${status ? `. ${status}` : ""}${place ? `. ${PLACE_LABEL[place]}` : ""}`}
        className={
          outgoing
            ? "max-w-[80%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 data-[active=true]:opacity-80"
            : "max-w-[80%] rounded-2xl rounded-bl-md bg-card px-3.5 py-2 data-[active=true]:opacity-80"
        }
      >
        {content ? (
          <Text
            className={
              outgoing
                ? "text-[15px] leading-5 text-primary-foreground"
                : "text-[15px] leading-5 text-foreground"
            }
          >
            <HighlightedText
              text={content}
              query={query}
              matchClassName={
                outgoing ? "bg-primary-foreground text-primary" : undefined
              }
            />
          </Text>
        ) : (
          <Text
            className={
              outgoing
                ? "text-sm text-primary-foreground/80 italic"
                : "text-sm text-muted-foreground italic"
            }
          >
            Message still arriving…
          </Text>
        )}
        <HStack className="mt-1 items-center gap-1.5 self-end">
          <Text
            className={
              outgoing
                ? "text-[11px] text-primary-foreground/75"
                : "text-[11px] text-muted-foreground"
            }
          >
            {formatClockTime(message.time)}
          </Text>
          {place && (
            // Keyed so a recycled row doesn't animate from another message.
            <PlaceMarks key={item.key} place={place} onPrimary={outgoing} />
          )}
        </HStack>
      </Pressable>
      {status && (
        <Text
          className={
            failed
              ? "mt-1 text-[11px] font-medium text-destructive"
              : "mt-1 text-[11px] text-muted-foreground"
          }
        >
          {status}
        </Text>
      )}
    </VStack>
  );

  if (!selecting) {
    return (
      <Box style={{ marginTop: grouped ? 3 : 12 }}>
        {focused && (
          <Box className="absolute -inset-x-4 -inset-y-1.5 bg-accent/20" />
        )}
        {bubble}
      </Box>
    );
  }
  return (
    <Pressable
      onPress={() => onToggle(message)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      className={
        selected
          ? "-mx-2 flex-row items-center gap-2 rounded-2xl bg-accent/15 px-2 py-1"
          : "-mx-2 flex-row items-center gap-2 rounded-2xl px-2 py-1"
      }
      style={{ marginTop: grouped ? 2 : 10 }}
    >
      {selected ? (
        <CircleCheck size={22} color={colors.accent} />
      ) : (
        <Circle size={22} color={colors.mutedForeground} />
      )}
      {bubble}
    </Pressable>
  );
});

function SelectionHeader({
  count,
  allSelected,
  onCancel,
  onSelectAll,
  onRemove,
  onDelete,
}: {
  count: number;
  allSelected: boolean;
  onCancel: () => void;
  onSelectAll: () => void;
  /** Missing when none of them can leave the MiFi. */
  onRemove?: () => void;
  onDelete: () => void;
}) {
  const colors = useAppColors();
  return (
    <HStack className="items-center gap-2 px-2 pt-1 pb-2">
      <Pressable
        onPress={onCancel}
        accessibilityRole="button"
        accessibilityLabel="Cancel selection"
        className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
      >
        <X size={22} color={colors.foreground} />
      </Pressable>
      <Text className="flex-1 text-base font-semibold text-foreground">
        {count} selected
      </Text>
      <Pressable
        onPress={onSelectAll}
        disabled={allSelected}
        accessibilityRole="button"
        accessibilityLabel="Select all"
        className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
      >
        <CheckCheck
          size={22}
          color={allSelected ? colors.mutedForeground : colors.foreground}
        />
      </Pressable>
      {onRemove && (
        <Pressable
          onPress={onRemove}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${count} messages from the MiFi`}
          className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
        >
          <CloudCheck size={22} color={colors.foreground} />
        </Pressable>
      )}
      <Pressable
        onPress={onDelete}
        disabled={count === 0}
        accessibilityRole="button"
        accessibilityLabel={`Delete ${count} messages`}
        className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
      >
        <Trash2 size={22} color={colors.destructive} />
      </Pressable>
    </HStack>
  );
}

function SearchHeader({
  query,
  position,
  total,
  listing,
  onChangeQuery,
  onStep,
  onList,
  onClose,
}: {
  query: string;
  /** Index of the focused match, oldest first. */
  position: number;
  total: number;
  listing: boolean;
  onChangeQuery: (query: string) => void;
  onStep: (step: 1 | -1) => void;
  onList: () => void;
  onClose: () => void;
}) {
  const colors = useAppColors();
  const canGoOlder = position > 0;
  const canGoNewer = position < total - 1;
  return (
    <HStack className="items-center gap-1 px-2 pt-1 pb-2">
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close search"
        className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
      >
        <X size={22} color={colors.foreground} />
      </Pressable>
      <Input className="h-11 flex-1 rounded-full border-0 bg-card px-4">
        <InputField
          placeholder="Search this conversation"
          value={query}
          onChangeText={onChangeQuery}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />
        {query.trim().length > 0 && (
          <Text
            accessibilityLiveRegion="polite"
            accessibilityLabel={
              total === 0
                ? "No matches"
                : listing
                  ? `${total} matches`
                  : `Match ${position + 1} of ${total}`
            }
            className="text-xs text-muted-foreground"
          >
            {listing || total === 0 ? total : `${position + 1}/${total}`}
          </Text>
        )}
      </Input>
      {!listing && total > 0 && (
        <>
          <Pressable
            onPress={() => onStep(-1)}
            disabled={!canGoOlder}
            accessibilityRole="button"
            accessibilityLabel="Older match"
            className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
          >
            <ChevronUp
              size={22}
              color={canGoOlder ? colors.foreground : colors.mutedForeground}
            />
          </Pressable>
          <Pressable
            onPress={() => onStep(1)}
            disabled={!canGoNewer}
            accessibilityRole="button"
            accessibilityLabel="Newer match"
            className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
          >
            <ChevronDown
              size={22}
              color={canGoNewer ? colors.foreground : colors.mutedForeground}
            />
          </Pressable>
          <Pressable
            onPress={onList}
            accessibilityRole="button"
            accessibilityLabel="List all matches"
            className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
          >
            <List size={20} color={colors.foreground} />
          </Pressable>
        </>
      )}
    </HStack>
  );
}

function ThreadHeader({
  phone,
  count,
  onSearch,
}: {
  phone: string;
  count?: number;
  onSearch: () => void;
}) {
  const router = useRouter();
  const colors = useAppColors();
  const name = useContactName(phone);
  const details = [
    name && phone,
    count !== undefined && (count === 1 ? "1 message" : `${count} messages`),
  ].filter(Boolean);
  return (
    <HStack className="items-center gap-2 px-2 pt-1 pb-2">
      <Pressable
        onPress={() => router.back()}
        accessibilityRole="button"
        accessibilityLabel="Back to messages"
        className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
      >
        <ChevronLeft size={24} color={colors.foreground} />
      </Pressable>
      <SenderAvatar name={name ?? phone} size={36} />
      <VStack className="flex-1">
        <Text
          numberOfLines={1}
          className="text-base font-semibold text-foreground"
        >
          {name ?? phone}
        </Text>
        {details.length > 0 && (
          <Text numberOfLines={1} className="text-xs text-muted-foreground">
            {details.join(" · ")}
          </Text>
        )}
      </VStack>
      {!name && canReply(phone) && (
        <Pressable
          onPress={() => openSaveContact(phone)}
          accessibilityRole="button"
          accessibilityLabel="Save contact"
          className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
        >
          <UserPlus size={20} color={colors.foreground} />
        </Pressable>
      )}
      <Pressable
        onPress={onSearch}
        disabled={!count}
        accessibilityRole="button"
        accessibilityLabel="Search this conversation"
        className="h-11 w-11 items-center justify-center rounded-full data-[active=true]:bg-card"
      >
        <Search
          size={20}
          color={count ? colors.foreground : colors.mutedForeground}
        />
      </Pressable>
    </HStack>
  );
}

function BubbleSkeleton({ outgoing }: { outgoing: boolean }) {
  return (
    <VStack className={outgoing ? "items-end" : "items-start"}>
      <Box className="mt-3">
        <Placeholder width={outgoing ? "45%" : "60%"} height={52} radius={18} />
      </Box>
    </VStack>
  );
}

export default function ThreadView({
  phone,
  openAt,
}: {
  phone: string;
  /** `messageKey` of the message to open at, instead of the newest. */
  openAt?: string;
}) {
  const router = useRouter();
  const all = useAllSms();
  const name = useContactName(phone) ?? phone;
  const partialError = all.data?.error;

  const messages = useMemo(
    () => threadMessages(all.data?.messages ?? [], phone),
    [all.data, phone],
  );
  const reports = useMemo(
    () => threadMessages(all.data?.reports ?? [], phone),
    [all.data, phone],
  );
  const items = useMemo(
    () => buildItems(messages, deliveryByMessage(messages, reports)),
    [messages, reports],
  );

  const { mutate: markRead } = useMarkRead();
  const requestedRead = useRef(new Set<string>());
  useEffect(() => {
    const unread = [...messages, ...reports].filter(
      (m) =>
        m.Smstat === Smstat.NEW && !requestedRead.current.has(messageKey(m)),
    );
    if (unread.length === 0) return;
    for (const m of unread) requestedRead.current.add(messageKey(m));
    markRead(unread.map((m) => m.Index));
  }, [messages, reports, markRead]);

  const listRef = useRef<FlashListRef<ThreadItem>>(null);
  const [flashing, setFlashing] = useState(openAt);
  useEffect(() => {
    const timer = setTimeout(() => setFlashing(undefined), FLASH_MS);
    return () => clearTimeout(timer);
  }, []);

  const [search, setSearch] = useState<string | null>(null);
  const searching = search !== null;
  const query = search ?? "";
  const [listing, setListing] = useState(true);
  const showingResults = listing && query.trim().length > 0;
  const [anchorKey, setAnchorKey] = useState(openAt);
  const [matchKey, setMatchKey] = useState<string>();
  const matches = useMemo(
    () => searchMessages(messages, query),
    [messages, query],
  );
  const results = useMemo(() => buildResults(items, matches), [items, matches]);
  const matchIndex = matches.findIndex((m) => messageKey(m) === matchKey);
  const position = matchIndex === -1 ? matches.length - 1 : matchIndex;
  const currentMatch = matches[position];
  const focusedKey = searching
    ? currentMatch && messageKey(currentMatch)
    : flashing;

  const showMatch = (message: SmsMessage | undefined) => {
    const key = message && messageKey(message);
    setMatchKey(key);
    const index = indexOfMessage(items, key);
    if (index === -1) return;
    void listRef.current?.scrollToIndex({
      index,
      animated: true,
      viewPosition: 0.5,
    });
  };
  const changeQuery = (text: string) => {
    setSearch(text);
    setListing(true);
    setMatchKey(undefined);
  };
  const openResult = useCallback((message: SmsMessage) => {
    const key = messageKey(message);
    Keyboard.dismiss();
    setMatchKey(key);
    setAnchorKey(key);
    setListing(false);
  }, []);
  const openIndex = indexOfMessage(items, anchorKey);

  const [actionsFor, setActionsFor] = useState<SmsMessage | null>(null);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const selecting = selected !== null;
  const chosen = useMemo(
    () => (selected ? messages.filter((m) => selected.has(messageKey(m))) : []),
    [messages, selected],
  );
  const deletable = messages.filter((m) => m.Index > 0);
  const selectable = showingResults
    ? matches.filter((m) => m.Index > 0)
    : deletable;

  const toggle = useCallback((message: SmsMessage) => {
    if (message.Index <= 0) return;
    const key = messageKey(message);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next.size > 0 ? next : null;
    });
  }, []);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (selecting) setSelected(null);
        else if (searching && !listing) setListing(true);
        else if (searching) setSearch(null);
        else return false;
        return true;
      },
    );
    return () => subscription.remove();
  }, [selecting, searching, listing]);

  const [removing, setRemoving] = useState<RemovalRequest | null>(null);
  const canLeaveMifi = useCanLeaveMifi();
  const placeOf = usePlaceOf();
  const afterRemoval = ({ kind, messages: removed }: RemovalRequest) => {
    setSelected(null);
    if (kind === "delete" && removed.length >= deletable.length) router.back();
  };

  const [draft, setDraft] = useState("");
  const { mutate: send, error: sendError } = useSendSms();

  const renderItem = useCallback(
    ({ item }: { item: ThreadItem }) =>
      item.type === "day" ? (
        <DaySeparator label={item.label} />
      ) : (
        <MessageBubble
          item={item}
          place={placeOf(item.message)}
          query={query}
          focused={!showingResults && messageKey(item.message) === focusedKey}
          selecting={selected !== null}
          selected={selected?.has(messageKey(item.message)) ?? false}
          onOpen={showingResults ? openResult : undefined}
          onLongPress={setActionsFor}
          onToggle={toggle}
        />
      ),
    [placeOf, selected, toggle, query, focusedKey, showingResults, openResult],
  );

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      {selecting ? (
        <SelectionHeader
          count={chosen.length}
          allSelected={chosen.length === selectable.length}
          onCancel={() => setSelected(null)}
          onSelectAll={() =>
            setSelected(new Set(selectable.map((m) => messageKey(m))))
          }
          onRemove={
            canLeaveMifi(chosen)
              ? () => setRemoving({ kind: "mifi", messages: chosen })
              : undefined
          }
          onDelete={() => setRemoving({ kind: "delete", messages: chosen })}
        />
      ) : searching ? (
        <SearchHeader
          query={query}
          position={position}
          total={matches.length}
          listing={showingResults}
          onChangeQuery={changeQuery}
          onList={() => setListing(true)}
          onStep={(step) => showMatch(matches[position + step])}
          onClose={() => setSearch(null)}
        />
      ) : (
        <ThreadHeader
          phone={phone}
          count={all.data ? messages.length : undefined}
          onSearch={() => changeQuery("")}
        />
      )}

      {all.isPending ? (
        <VStack className="px-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <BubbleSkeleton key={i} outgoing={i % 3 === 2} />
          ))}
        </VStack>
      ) : all.error && messages.length === 0 ? (
        <VStack className="items-center gap-3 px-8 pt-16">
          <Text className="text-center text-sm text-foreground">
            Couldn&apos;t load this conversation.
          </Text>
          <Text className="text-center text-xs text-muted-foreground">
            {all.error.message}
          </Text>
          <Button variant="outline" onPress={() => void all.refetch()}>
            <ButtonText>Try again</ButtonText>
          </Button>
        </VStack>
      ) : showingResults ? (
        <FlashList
          key="results"
          data={results}
          renderItem={renderItem}
          keyExtractor={(item) => item.key}
          getItemType={(item) => item.type}
          initialScrollIndex={Math.max(0, indexOfMessage(results, matchKey))}
          maintainVisibleContentPosition={{ disabled: true }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12 }}
          ListEmptyComponent={
            <Text className="pt-16 text-center text-sm text-muted-foreground">
              Nothing matches “{query.trim()}” in this conversation.
            </Text>
          }
        />
      ) : (
        <FlashList
          key="thread"
          ref={listRef}
          data={items}
          renderItem={renderItem}
          keyExtractor={(item) => item.key}
          getItemType={(item) => item.type}
          initialScrollIndex={
            openIndex === -1 ? Math.max(0, items.length - 1) : openIndex
          }
          initialScrollIndexParams={
            openIndex === -1 ? undefined : { viewOffset: OPEN_AT_OFFSET }
          }
          keyboardShouldPersistTaps="handled"
          maintainVisibleContentPosition={{
            startRenderingFromBottom: true,
            autoscrollToBottomThreshold: 0.2,
          }}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingBottom: 12,
          }}
          ListEmptyComponent={
            <Text className="pt-16 text-center text-sm text-muted-foreground">
              No messages with {name}.
            </Text>
          }
          ListFooterComponent={
            partialError ? (
              <Text className="pt-4 text-center text-xs text-destructive">
                Some messages couldn&apos;t be loaded: {partialError.message}
              </Text>
            ) : null
          }
          refreshControl={
            <RefreshControl
              refreshing={all.isRefetching}
              onRefresh={() => void all.refetch()}
            />
          }
        />
      )}
      {canReply(phone) && !selecting && !searching && (
        <Composer
          text={draft}
          onChangeText={setDraft}
          disabled={!all.data}
          error={sendError?.message}
          onSend={(text, restore) =>
            send({ phone, text }, { onError: restore })
          }
        />
      )}
      <MessageActions
        message={actionsFor}
        onClose={() => setActionsFor(null)}
        onRemove={setRemoving}
        onSelect={toggle}
      />
      <RemovalDialog
        request={removing}
        onClose={() => setRemoving(null)}
        onConfirmed={afterRemoval}
      />
    </KeyboardAvoidingView>
  );
}
