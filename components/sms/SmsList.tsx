import Placeholder from "@/components/common/Placeholder";
import { useTabBarClearance } from "@/components/TabBar";
import { Box } from "@/components/ui/box";
import { Button, ButtonText } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { HStack } from "@/components/ui/hstack";
import { Input, InputField, InputSlot } from "@/components/ui/input";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { formatListTime } from "@/src/api/utils";
import type { SmsMessage } from "@/src/api/types/sms";
import { useAllSms, useDeviceNotifications } from "@/src/hooks/useAllSms";
import { useContacts, type PhoneContacts } from "@/src/contacts/contacts";
import { useAppColors } from "@/src/hooks/useAppColors";
import { openSaveContact, useContactName } from "@/src/hooks/useContactNames";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import {
  MessageSquare,
  Search,
  SquarePen,
  UserPlus,
  X,
} from "@/components/icons";
import { memo, useCallback, useMemo, useState } from "react";
import { RefreshControl } from "react-native";
import ActionSheet, { ActionItem } from "./ActionSheet";
import ComposeSheet from "./ComposeSheet";
import HighlightedText from "./HighlightedText";
import {
  RemovalDialog,
  RemovalItems,
  type RemovalRequest,
} from "./RemovalActions";
import SenderAvatar from "./SenderAvatar";
import { smsStorageLevel, SmsSettingsButton } from "./SmsStorage";
import {
  canReply,
  filterThreads,
  groupThreads,
  isOutgoing,
  matchSnippet,
  messageKey,
  searchMessages,
  threadMessages,
  type SmsThread,
} from "./threads";

const FAB_SIZE = 56;

type ListItem =
  | { type: "header"; key: string; label: string }
  | { type: "thread"; key: string; thread: SmsThread }
  | { type: "message"; key: string; message: SmsMessage };

function threadItems(threads: SmsThread[]): ListItem[] {
  return threads.map((thread) => ({
    type: "thread",
    key: thread.normalizedPhone,
    thread,
  }));
}

function searchItems(
  threads: SmsThread[],
  messages: SmsMessage[],
  query: string,
  contacts: PhoneContacts,
): ListItem[] {
  const senders = filterThreads(threads, query, contacts);
  const matches = searchMessages(messages, query).reverse();
  const items: ListItem[] = [];
  if (senders.length > 0) {
    items.push(
      {
        type: "header",
        key: "header-threads",
        label: `Conversations · ${senders.length}`,
      },
      ...threadItems(senders),
    );
  }
  if (matches.length > 0) {
    items.push(
      {
        type: "header",
        key: "header-messages",
        label: `Messages · ${matches.length}`,
      },
      ...matches.map((message): ListItem => ({
        type: "message",
        key: `message-${messageKey(message)}`,
        message,
      })),
    );
  }
  return items;
}

function previewText(thread: SmsThread): string {
  const content =
    thread.lastMessage.Content.trim() || "Message still arriving…";
  return isOutgoing(thread.lastMessage) ? `You: ${content}` : content;
}

const ThreadRow = memo(function ThreadRow({
  item,
  onLongPress,
}: {
  item: SmsThread;
  onLongPress: (thread: SmsThread) => void;
}) {
  const router = useRouter();
  const unread = item.unreadCount > 0;
  const preview = previewText(item);
  const name = useContactName(item.phone) ?? item.phone;

  return (
    <Pressable
      onPress={() =>
        router.push({
          pathname: "/conversation/[phone]",
          params: { phone: item.phone },
        })
      }
      onLongPress={() => onLongPress(item)}
      accessibilityHint="Long press to save the contact, delete it or remove it from the MiFi"
      accessibilityRole="button"
      accessibilityLabel={`${name}${unread ? `, ${item.unreadCount} unread` : ""}. ${preview}`}
      className="flex-row items-center gap-3 rounded-2xl px-3 py-3 data-[active=true]:bg-card"
    >
      <SenderAvatar name={name} />
      <VStack className="flex-1 gap-0.5">
        <HStack className="items-baseline gap-2">
          <Text
            numberOfLines={1}
            className={
              unread
                ? "flex-1 text-base font-semibold text-foreground"
                : "flex-1 text-base font-medium text-foreground"
            }
          >
            {name}
          </Text>
          <Text
            className={
              unread
                ? "text-xs font-semibold text-accent"
                : "text-xs text-muted-foreground"
            }
          >
            {formatListTime(item.lastMessage.time)}
          </Text>
        </HStack>
        <HStack className="items-start gap-2">
          <Text
            numberOfLines={2}
            className={
              unread
                ? "flex-1 text-sm text-foreground"
                : "flex-1 text-sm text-muted-foreground"
            }
          >
            {preview}
          </Text>
          {unread && (
            <Box className="mt-0.5 h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5">
              <Text className="text-[11px] font-bold text-primary-foreground">
                {item.unreadCount > 99 ? "99+" : item.unreadCount}
              </Text>
            </Box>
          )}
        </HStack>
      </VStack>
    </Pressable>
  );
});

const MessageRow = memo(function MessageRow({
  message,
  query,
}: {
  message: SmsMessage;
  query: string;
}) {
  const router = useRouter();
  const time = formatListTime(message.time);
  const name = useContactName(message.Phone) ?? message.Phone;

  return (
    <Pressable
      onPress={() =>
        router.push({
          pathname: "/conversation/[phone]",
          params: { phone: message.Phone, message: messageKey(message) },
        })
      }
      accessibilityRole="button"
      accessibilityHint="Opens the conversation at this message"
      accessibilityLabel={`${name}, ${time}. ${message.Content.trim()}`}
      className="flex-row items-center gap-3 rounded-2xl px-3 py-3 data-[active=true]:bg-card"
    >
      <SenderAvatar name={name} />
      <VStack className="flex-1 gap-0.5">
        <HStack className="items-baseline gap-2">
          <Text
            numberOfLines={1}
            className="flex-1 text-base font-medium text-foreground"
          >
            {name}
          </Text>
          <Text className="text-xs text-muted-foreground">{time}</Text>
        </HStack>
        <Text numberOfLines={2} className="text-sm text-muted-foreground">
          {isOutgoing(message) ? "You: " : ""}
          <HighlightedText
            text={matchSnippet(message.Content, query)}
            query={query}
          />
        </Text>
      </VStack>
    </Pressable>
  );
});

function ThreadActionsHeader({
  phone,
  onClose,
}: {
  phone: string;
  onClose: () => void;
}) {
  const name = useContactName(phone);
  return (
    <>
      <VStack className="px-2 pb-2">
        <Text className="text-base font-semibold text-foreground">
          {name ?? phone}
        </Text>
        {name && <Text className="text-sm text-muted-foreground">{phone}</Text>}
      </VStack>
      {!name && canReply(phone) && (
        <ActionItem
          icon={UserPlus}
          label="Save contact"
          onPress={() => {
            onClose();
            openSaveContact(phone);
          }}
        />
      )}
    </>
  );
}

function RowSkeleton() {
  return (
    <HStack className="items-center gap-3 px-3 py-3">
      <Placeholder width={44} height={44} radius={22} />
      <VStack className="flex-1 gap-2">
        <Placeholder width="40%" height={14} />
        <Placeholder width="80%" height={12} />
      </VStack>
    </HStack>
  );
}

function EmptyState({ search }: { search: string }) {
  const colors = useAppColors();
  return (
    <VStack className="items-center gap-2 px-8 pt-16">
      <MessageSquare size={28} color={colors.mutedForeground} />
      <Text className="text-center font-medium text-foreground">
        {search ? `Nothing matches “${search}”` : "No messages yet"}
      </Text>
      <Text className="text-center text-sm text-muted-foreground">
        {search
          ? "Search looks at sender names, numbers and message text."
          : "Texts sent to the SIM in your MiFi show up here."}
      </Text>
    </VStack>
  );
}

export default function SmsList() {
  const colors = useAppColors();
  const router = useRouter();
  const clearance = useTabBarClearance();
  const [search, setSearch] = useState("");
  const query = search.trim();
  const searching = query.length > 0;

  const all = useAllSms();
  const partialError = all.data?.error;
  const deviceSaysFull = useDeviceNotifications().data?.SmsStorageFull === 1;
  const storage = smsStorageLevel(all.data?.storage, deviceSaysFull);

  const threads = useMemo(
    () => groupThreads(all.data?.messages ?? []),
    [all.data],
  );
  const contacts = useContacts((s) => s.contacts);
  const visible = useMemo(
    () =>
      query
        ? searchItems(threads, all.data?.messages ?? [], query, contacts)
        : threadItems(threads),
    [threads, all.data, query, contacts],
  );
  const unreadTotal = useMemo(
    () => threads.reduce((sum, t) => sum + t.unreadCount, 0),
    [threads],
  );

  const [actionsFor, setActionsFor] = useState<SmsThread | null>(null);
  const [removing, setRemoving] = useState<RemovalRequest | null>(null);
  const [composing, setComposing] = useState(false);

  const renderItem = useCallback(
    ({ item }: { item: ListItem }) => {
      if (item.type === "header") {
        return (
          <Text className="px-3 pt-4 pb-1 text-xs font-semibold text-muted-foreground">
            {item.label}
          </Text>
        );
      }
      if (item.type === "message") {
        return <MessageRow message={item.message} query={query} />;
      }
      return <ThreadRow item={item.thread} onLongPress={setActionsFor} />;
    },
    [query],
  );

  const summary = all.data
    ? `${threads.length} conversations${unreadTotal > 0 ? ` · ${unreadTotal} unread` : ""}`
    : "Loading messages…";

  return (
    <VStack className="flex-1">
      <VStack className="gap-3 px-4 pt-2 pb-2">
        <HStack className="items-center justify-between gap-3">
          <VStack className="flex-1">
            <Heading size="2xl">SMS</Heading>
            <Text className="text-sm text-muted-foreground">{summary}</Text>
          </VStack>
          <SmsSettingsButton
            tone={storage?.tone}
            onPress={() => router.push("/sms-settings")}
          />
        </HStack>
        <Input className="h-11 rounded-full border-0 bg-card px-4">
          <InputSlot>
            <Search size={16} color={colors.mutedForeground} />
          </InputSlot>
          <InputField
            placeholder="Search messages"
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
          {search.length > 0 && (
            <InputSlot
              onPress={() => setSearch("")}
              accessibilityLabel="Clear search"
              hitSlop={8}
            >
              <X size={16} color={colors.mutedForeground} />
            </InputSlot>
          )}
        </Input>
      </VStack>

      {all.isPending ? (
        <VStack className="px-2">
          {Array.from({ length: 7 }).map((_, i) => (
            <RowSkeleton key={i} />
          ))}
        </VStack>
      ) : all.error && threads.length === 0 ? (
        <VStack className="items-center gap-3 px-8 pt-16">
          <Text className="text-center text-sm text-foreground">
            Couldn&apos;t load messages.
          </Text>
          <Text className="text-center text-xs text-muted-foreground">
            {all.error.message}
          </Text>
          <Button variant="outline" onPress={() => void all.refetch()}>
            <ButtonText>Try again</ButtonText>
          </Button>
        </VStack>
      ) : (
        <FlashList
          key={searching ? "results" : "threads"}
          data={visible}
          renderItem={renderItem}
          keyExtractor={(item) => item.key}
          getItemType={(item) => item.type}
          maintainVisibleContentPosition={{ disabled: searching }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{
            paddingHorizontal: 8,
            paddingBottom: clearance + FAB_SIZE + 16,
          }}
          ListEmptyComponent={<EmptyState search={query} />}
          refreshControl={
            <RefreshControl
              refreshing={all.isRefetching}
              onRefresh={() => void all.refetch()}
            />
          }
          ListFooterComponent={
            visible.length > 0 && (partialError || !searching) ? (
              <Text
                className={
                  partialError
                    ? "px-6 py-4 text-center text-xs text-destructive"
                    : "px-6 py-4 text-center text-xs text-muted-foreground"
                }
              >
                {partialError
                  ? `Some messages couldn't be loaded: ${partialError.message}`
                  : `${all.data?.inboxCount ?? 0} received · ${all.data?.sentCount ?? 0} sent`}
              </Text>
            ) : null
          }
        />
      )}
      <Pressable
        onPress={() => setComposing(true)}
        accessibilityRole="button"
        accessibilityLabel="New message"
        className="absolute right-5 items-center justify-center rounded-2xl bg-primary shadow-lg data-[active=true]:opacity-80"
        style={{ bottom: clearance + 8, width: FAB_SIZE, height: FAB_SIZE }}
      >
        <SquarePen size={22} color={colors.primaryForeground} />
      </Pressable>
      <ComposeSheet visible={composing} onClose={() => setComposing(false)} />
      <ActionSheet
        isOpen={actionsFor !== null}
        onClose={() => setActionsFor(null)}
      >
        {actionsFor && (
          <VStack>
            <ThreadActionsHeader
              phone={actionsFor.phone}
              onClose={() => setActionsFor(null)}
            />
            <RemovalItems
              messages={threadMessages(
                all.data?.messages ?? [],
                actionsFor.phone,
              ).filter((m) => m.Index > 0)}
              onChoose={(request) => {
                setActionsFor(null);
                setRemoving(request);
              }}
            />
          </VStack>
        )}
      </ActionSheet>
      <RemovalDialog request={removing} onClose={() => setRemoving(null)} />
    </VStack>
  );
}
