import { API_BASE_URL } from '../config/api';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { io } from 'socket.io-client';
import AppLayout from '../components/AppLayout';
import {
  EmptyState,
  LoadingState,
  PageHeader,
  SecondaryButton,
} from '../components/ui/Primitives';
import LoungeCard from '../components/ui/LoungeCard';
import ClubCard from '../components/ui/ClubCard';
import { GraduationCapIcon, LockIcon, PlusIcon } from '../components/ui/Icons';
import './CampusConnect.css';
import { getErrorMessage } from '../utils/getErrorMessage';

const API = API_BASE_URL;

function Avatar({ person, className = '' }) {
  if (person?.profilePhoto || person?.senderPhoto) {
    return (
      <img
        className={`campus-avatar ${className}`}
        src={person.profilePhoto || person.senderPhoto}
        alt=""
      />
    );
  }
  const name = person?.fullname || person?.senderName || 'Campus user';
  return (
    <span className={`campus-avatar campus-avatar-fallback ${className}`}>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

function renderMessageText(text, mentions = []) {
  if (!text || !mentions.length) return text;
  const names = [...new Set(mentions.map((mention) => mention.fullname).filter(Boolean))].sort(
    (a, b) => b.length - a.length
  );
  if (!names.length) return text;
  const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`(@(?:${names.map(escapeRegExp).join('|')}))`, 'gi');
  const parts = text.split(matcher);
  return parts.map((part, index) => {
    const mentioned = names.find((name) => part.toLowerCase() === `@${name}`.toLowerCase());
    return mentioned ? (
      <strong className="campus-mention" key={`${part}-${index}`}>
        {part}
      </strong>
    ) : (
      part
    );
  });
}

function CampusConnect() {
  const nav = useNavigate();
  const socketRef = useRef(null);
  const endRef = useRef(null);
  const messagesPaneRef = useRef(null);
  const fileInputRef = useRef(null);
  const messageInputRef = useRef(null);
  const selectedGroupRef = useRef(null);
  const activeChatKeyRef = useRef('lounge');
  const groupLoadedIdsRef = useRef(new Set());
  const groupMessageRequestsRef = useRef(new Map());
  const groupMessageIdsRef = useRef(new Map());
  const publicMessageIdsRef = useRef(new Set());
  const groupsRef = useRef([]);
  const currentUserIdRef = useRef('');
  const toastTimerRef = useRef(null);
  const mentionRangeRef = useRef(null);
  const shouldAutoScrollRef = useRef(true);

  const [viewMode, setViewMode] = useState('hub'); // 'hub' | 'chat'
  const [chat, setChat] = useState([]);
  const [groupMessagesById, setGroupMessagesById] = useState({});
  const [groups, setGroups] = useState([]);
  const [unreadCounts, setUnreadCounts] = useState({});
  const [activeGroupId, setActiveGroupId] = useState(null);
  const [profile, setProfile] = useState(null);
  const [message, setMessage] = useState('');
  const [imagePreview, setImagePreview] = useState(null);
  const [messageMentions, setMessageMentions] = useState([]);
  const [mentionQuery, setMentionQuery] = useState(null);
  const [mentionResults, setMentionResults] = useState([]);
  const [searchingMentions, setSearchingMentions] = useState(false);
  const [loadingGroupId, setLoadingGroupId] = useState(null);
  const [toast, setToast] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [groupName, setGroupName] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [memberResults, setMemberResults] = useState([]);
  const [selectedPeople, setSelectedPeople] = useState([]);
  const [searchingPeople, setSearchingPeople] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showAddPeople, setShowAddPeople] = useState(false);
  const [loadingGroups, setLoadingGroups] = useState(true);

  const activeGroup = useMemo(
    () => groups.find((group) => group._id === activeGroupId) || null,
    [groups, activeGroupId]
  );
  const myId = profile?._id ? String(profile._id) : '';
  const myGroupRole = activeGroup?.members.find((member) => member.userId === myId)?.groupRole;
  const isGroupAdmin = myGroupRole === 'admin';
  const activeChatKey = activeGroupId || 'lounge';
  const visibleMessages = useMemo(
    () => (activeGroup ? groupMessagesById[activeGroup._id] || [] : chat),
    [activeGroup, groupMessagesById, chat]
  );

  useEffect(() => {
    currentUserIdRef.current = myId;
  }, [myId]);

  useEffect(() => {
    groupsRef.current = groups;
  }, [groups]);

  const userRole = profile?.role || 'Student';
  const isStudentUser = userRole === 'Student';
  const isFacultyUser = userRole === 'Faculty';

  const loungeParticipantCount = useMemo(() => {
    const senders = new Set();
    chat.forEach((m) => {
      if (m.senderId) senders.add(String(m.senderId));
    });
    return senders.size;
  }, [chat]);

  const addUnread = (key) => {
    if (
      viewMode === 'chat' &&
      activeChatKeyRef.current === key &&
      shouldAutoScrollRef.current
    ) {
      return;
    }
    setUnreadCounts((previous) => ({ ...previous, [key]: (previous[key] || 0) + 1 }));
  };

  const markChatRead = (key) =>
    setUnreadCounts((previous) => (previous[key] ? { ...previous, [key]: 0 } : previous));

  const showToast = (text, type = 'error') => {
    setToast({ text, type });
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4200);
  };

  const loadGroupMedia = (groupId, missingImageIds) => {
    if (!missingImageIds.length) return;
    axios
      .get(`${API}/campus-groups/${groupId}/media`, {
        params: { ids: missingImageIds.join(',') },
        withCredentials: true,
      })
      .then(({ data }) => {
        const imagesById = data?.imagesById || {};
        if (!Object.keys(imagesById).length) return;
        setGroupMessagesById((previous) => ({
          ...previous,
          [groupId]: (previous[groupId] || []).map((item) => {
            const img = imagesById[String(item._id)];
            return img ? { ...item, image: img } : item;
          }),
        }));
      })
      .catch(() => {});
  };

  const loadGroupMessages = (groupId, reportError = false) => {
    if (groupLoadedIdsRef.current.has(groupId)) return Promise.resolve();
    const pending = groupMessageRequestsRef.current.get(groupId);
    if (pending) return pending;
    const request = axios
      .get(`${API}/campus-groups/${groupId}/messages`, {
        params: { includeMedia: '0', limit: 50 },
        withCredentials: true,
      })
      .then(({ data }) => {
        const history = data || [];
        const ids = groupMessageIdsRef.current.get(groupId) || new Set();
        history.forEach((item) => ids.add(String(item._id)));
        groupMessageIdsRef.current.set(groupId, ids);
        setGroupMessagesById((previous) => {
          const merged = new Map(history.map((item) => [String(item._id), item]));
          (previous[groupId] || []).forEach((item) => {
            const existing = merged.get(String(item._id));
            merged.set(String(item._id), existing ? { ...existing, ...item } : item);
          });
          return {
            ...previous,
            [groupId]: [...merged.values()].sort(
              (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
            ),
          };
        });
        groupLoadedIdsRef.current.add(groupId);
        const missingImageIds = history
          .filter((item) => item.hasImage && !item.image && !item.unsent)
          .map((item) => String(item._id));
        if (missingImageIds.length > 0) {
          loadGroupMedia(groupId, missingImageIds);
        }
      })
      .catch((error) => {
        if (reportError) showToast(getErrorMessage(error, 'Could not load group messages'));
        throw error;
      })
      .finally(() => groupMessageRequestsRef.current.delete(groupId));
    groupMessageRequestsRef.current.set(groupId, request);
    return request;
  };

  const loadGroups = async () => {
    try {
      const { data } = await axios.get(`${API}/campus-groups`, {
        params: { summary: '1' },
        withCredentials: true,
      });
      const nextGroups = data || [];
      setGroups(nextGroups);
      if (socketRef.current?.connected) {
        nextGroups.forEach((group) =>
          socketRef.current.emit('campus_group_join', { groupId: group._id })
        );
      }
    } catch (error) {
      showToast(getErrorMessage(error, 'Could not load group chats'));
    } finally {
      setLoadingGroups(false);
    }
  };

  useEffect(() => {
    let alive = true;
    axios
      .get(`${API}/profile`, { withCredentials: true })
      .then(({ data }) => {
        if (!alive) return;
        setProfile(data);
        try {
          const storedUnread = JSON.parse(
            localStorage.getItem(`swish-campus-unread:${data?._id}`) || '{}'
          );
          const safeUnread =
            storedUnread && typeof storedUnread === 'object'
              ? Object.fromEntries(
                  Object.entries(storedUnread)
                    .filter(([, count]) => Number.isFinite(count) && count > 0)
                    .map(([key, count]) => [key, Math.floor(count)])
                )
              : {};
          setUnreadCounts(safeUnread);
        } catch {
          setUnreadCounts({});
        }
      })
      .catch((error) => {
        if (error?.response?.status === 401) {
          nav('/login');
          return;
        }
        showToast(getErrorMessage(error));
      });

    axios
      .get(`${API}/campus-chat/history`, { withCredentials: true })
      .then(({ data }) => {
        if (!alive) return;
        const messages = data || [];
        publicMessageIdsRef.current = new Set(messages.map((item) => String(item._id)));
        setChat(messages);
      })
      .catch((error) => showToast(getErrorMessage(error)));

    axios
      .get(`${API}/campus-groups`, { params: { summary: '1' }, withCredentials: true })
      .then(({ data }) => {
        if (!alive) return;
        const nextGroups = data || [];
        setGroups(nextGroups);
        if (socketRef.current?.connected) {
          nextGroups.forEach((group) =>
            socketRef.current.emit('campus_group_join', { groupId: group._id })
          );
        }
      })
      .catch((error) => {
        if (alive) showToast(getErrorMessage(error, 'Could not load group chats'));
      })
      .finally(() => {
        if (alive) setLoadingGroups(false);
      });

    const socket = io(API, { withCredentials: true });
    socketRef.current = socket;
    const joinMemberGroups = () => {
      groupsRef.current.forEach((group) =>
        socket.emit('campus_group_join', { groupId: group._id })
      );
    };
    socket.on('connect', joinMemberGroups);
    socket.on('campus_message', (msg) => {
      const id = String(msg._id);
      if (publicMessageIdsRef.current.has(id)) return;
      publicMessageIdsRef.current.add(id);
      if (String(msg.senderId) !== currentUserIdRef.current) addUnread('lounge');
      setChat((previous) => [...previous, msg]);
    });
    socket.on('campus_message_updated', ({ messageId, text, editedAt }) => {
      setChat((previous) =>
        previous.map((item) =>
          String(item._id) === String(messageId) ? { ...item, text, editedAt } : item
        )
      );
    });
    socket.on('campus_message_removed', ({ messageId }) => {
      setChat((previous) =>
        previous.map((item) =>
          String(item._id) === String(messageId)
            ? { ...item, text: '', image: null, unsent: true }
            : item
        )
      );
    });
    socket.on('campus_message_reactions', ({ messageId, reactions }) => {
      setChat((previous) =>
        previous.map((item) =>
          String(item._id) === String(messageId) ? { ...item, reactions } : item
        )
      );
    });
    socket.on('campus_group_message', (msg) => {
      const groupId = String(msg.groupId);
      const id = String(msg._id);
      if (!groupMessageIdsRef.current.has(groupId))
        groupMessageIdsRef.current.set(groupId, new Set());
      const knownIds = groupMessageIdsRef.current.get(groupId);
      if (knownIds.has(id)) return;
      knownIds.add(id);
      if (String(msg.senderId) !== currentUserIdRef.current) addUnread(groupId);
      setGroupMessagesById((previous) => ({
        ...previous,
        [groupId]: [...(previous[groupId] || []), msg],
      }));
    });
    socket.on('campus_group_message_updated', ({ groupId, messageId, text, editedAt }) => {
      setGroupMessagesById((previous) => ({
        ...previous,
        [groupId]: (previous[groupId] || []).map((item) =>
          String(item._id) === String(messageId) ? { ...item, text, editedAt } : item
        ),
      }));
    });
    socket.on('campus_group_message_removed', ({ groupId, messageId }) => {
      setGroupMessagesById((previous) => ({
        ...previous,
        [groupId]: (previous[groupId] || []).map((item) =>
          String(item._id) === String(messageId)
            ? { ...item, text: '', image: null, unsent: true }
            : item
        ),
      }));
    });
    socket.on('campus_group_message_reactions', ({ groupId, messageId, reactions }) => {
      setGroupMessagesById((previous) => ({
        ...previous,
        [groupId]: (previous[groupId] || []).map((item) =>
          String(item._id) === String(messageId) ? { ...item, reactions } : item
        ),
      }));
    });
    socket.on('campus_group_changed', loadGroups);
    socket.on('campus_group_removed', ({ groupId }) => {
      setGroups((previous) => previous.filter((group) => group._id !== String(groupId)));
      if (String(selectedGroupRef.current) === String(groupId)) {
        selectedGroupRef.current = null;
        setActiveGroupId(null);
        setViewMode('hub');
        setGroupMessagesById((previous) => {
          const next = { ...previous };
          delete next[String(groupId)];
          return next;
        });
        groupLoadedIdsRef.current.delete(String(groupId));
        showToast('You are no longer a member of this group.');
      }
    });
    socket.on('campus_group_error', (text) => showToast(text));
    socket.on('chat_error', (text) => showToast(text));
    socket.on('connect_error', () => showToast('Could not connect to chat'));

    return () => {
      alive = false;
      socket.disconnect();
      socketRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!myId) return;
    try {
      localStorage.setItem(`swish-campus-unread:${myId}`, JSON.stringify(unreadCounts));
    } catch {
      /* storage may be unavailable */
    }
  }, [myId, unreadCounts]);

  useEffect(() => {
    const chatKey = activeGroupId || 'lounge';
    activeChatKeyRef.current = chatKey;
    shouldAutoScrollRef.current = true;
    if (!activeGroupId || groupLoadedIdsRef.current.has(activeGroupId)) return;
    let alive = true;
    loadGroupMessages(activeGroupId, true)
      .finally(() => {
        if (alive) {
          setLoadingGroupId((current) => (current === activeGroupId ? null : current));
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeGroupId]);

  useEffect(() => {
    const socket = socketRef.current;
    if (socket?.connected)
      groups.forEach((group) => socket.emit('campus_group_join', { groupId: group._id }));
  }, [groups]);

  useEffect(() => {
    if (viewMode !== 'chat' || !shouldAutoScrollRef.current) return;
    const frame = window.requestAnimationFrame(() =>
      messagesPaneRef.current?.scrollTo({
        top: messagesPaneRef.current.scrollHeight,
        behavior: 'smooth',
      })
    );
    return () => window.cancelAnimationFrame(frame);
  }, [visibleMessages, activeChatKey, viewMode]);

  useEffect(() => {
    if (!dialog || memberSearch.trim().length < 2) {
      return undefined;
    }
    let alive = true;
    const timer = window.setTimeout(async () => {
      setSearchingPeople(true);
      try {
        const { data } = await axios.get(`${API}/campus-groups/people`, {
          params: { q: memberSearch.trim() },
          withCredentials: true,
        });
        if (alive) setMemberResults(data || []);
      } catch (error) {
        if (alive) showToast(getErrorMessage(error, 'Could not search campus members'));
      } finally {
        if (alive) setSearchingPeople(false);
      }
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [dialog, memberSearch]);

  useEffect(() => {
    if (mentionQuery === null) {
      return undefined;
    }
    let alive = true;
    const timer = window.setTimeout(async () => {
      setSearchingMentions(true);
      try {
        const { data } = await axios.get(`${API}/campus-chat/mentions`, {
          params: { q: mentionQuery, ...(activeGroupId ? { groupId: activeGroupId } : {}) },
          withCredentials: true,
        });
        if (alive) setMentionResults(data || []);
      } catch (error) {
        if (alive) showToast(getErrorMessage(error, 'Could not search chat members'));
      } finally {
        if (alive) setSearchingMentions(false);
      }
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [mentionQuery, activeGroupId]);

  const openGroup = (group) => {
    selectedGroupRef.current = group._id;
    activeChatKeyRef.current = group._id;
    markChatRead(group._id);
    shouldAutoScrollRef.current = true;
    if (!groupLoadedIdsRef.current.has(group._id)) {
      setLoadingGroupId(group._id);
      void loadGroupMessages(group._id, true)
        .finally(() => {
          setLoadingGroupId((current) => (current === group._id ? null : current));
        })
        .catch(() => {});
    }
    setActiveGroupId(group._id);
    setViewMode('chat');
    setDialog(null);
  };

  const openLounge = () => {
    selectedGroupRef.current = null;
    activeChatKeyRef.current = 'lounge';
    markChatRead('lounge');
    shouldAutoScrollRef.current = true;
    setActiveGroupId(null);
    setViewMode('chat');
  };

  const openCreateDialog = () => {
    setGroupName('');
    setMemberSearch('');
    setMemberResults([]);
    setSelectedPeople([]);
    setDialog('create');
  };

  const openMembersDialog = () => {
    setMemberSearch('');
    setMemberResults([]);
    setSelectedPeople([]);
    setShowAddPeople(false);
    setDialog('members');
    if (activeGroup && !activeGroup.photosLoaded) {
      axios
        .get(`${API}/campus-groups/${activeGroup._id}`, { withCredentials: true })
        .then(({ data }) => {
          if (!data?._id) return;
          setGroups((previous) =>
            previous.map((group) =>
              group._id === data._id
                ? { ...group, members: data.members, photosLoaded: true }
                : group
            )
          );
        })
        .catch(() => {});
    }
  };

  const toggleSelectedPerson = (person) => {
    setSelectedPeople((previous) =>
      previous.some((item) => item._id === person._id)
        ? previous.filter((item) => item._id !== person._id)
        : [...previous, person]
    );
  };

  const createGroup = async (event) => {
    event.preventDefault();
    if (!groupName.trim() || selectedPeople.length === 0) return;
    setSaving(true);
    try {
      const { data } = await axios.post(
        `${API}/campus-groups`,
        {
          name: groupName.trim(),
          memberIds: selectedPeople.map((person) => person._id),
        },
        { withCredentials: true }
      );
      setGroups((previous) => [data, ...previous.filter((group) => group._id !== data._id)]);
      openGroup(data);
      showToast('Group created', 'success');
    } catch (error) {
      showToast(getErrorMessage(error, 'Could not create this group'));
    } finally {
      setSaving(false);
    }
  };

  const addSelectedMembers = async () => {
    if (!activeGroup || selectedPeople.length === 0) return;
    setSaving(true);
    try {
      const { data } = await axios.post(
        `${API}/campus-groups/${activeGroup._id}/members`,
        {
          memberIds: selectedPeople.map((person) => person._id),
        },
        { withCredentials: true }
      );
      setGroups((previous) => previous.map((group) => (group._id === data._id ? data : group)));
      setSelectedPeople([]);
      setMemberSearch('');
      setMemberResults([]);
      showToast('Members added', 'success');
    } catch (error) {
      showToast(getErrorMessage(error, 'Could not add these members'));
    } finally {
      setSaving(false);
    }
  };

  const changeMemberRole = async (member, groupRole) => {
    try {
      const { data } = await axios.patch(
        `${API}/campus-groups/${activeGroup._id}/members/${member.userId}`,
        { groupRole },
        { withCredentials: true }
      );
      setGroups((previous) => previous.map((group) => (group._id === data._id ? data : group)));
      showToast(
        groupRole === 'admin'
          ? `${member.fullname} is now an admin`
          : `${member.fullname} is now a member`,
        'success'
      );
    } catch (error) {
      showToast(getErrorMessage(error, 'Could not update this member'));
    }
  };

  const removeMember = async (member) => {
    if (!window.confirm(`Remove ${member.fullname} from ${activeGroup.name}?`)) return;
    try {
      const { data } = await axios.delete(
        `${API}/campus-groups/${activeGroup._id}/members/${member.userId}`,
        { withCredentials: true }
      );
      setGroups((previous) => previous.map((group) => (group._id === data._id ? data : group)));
      showToast(`${member.fullname} removed`, 'success');
    } catch (error) {
      showToast(getErrorMessage(error, 'Could not remove this member'));
    }
  };

  const leaveGroup = async () => {
    if (!activeGroup || !window.confirm(`Leave ${activeGroup.name}? You will no longer see its messages.`))
      return;
    try {
      await axios.delete(`${API}/campus-groups/${activeGroup._id}/leave`, { withCredentials: true });
      setGroups((previous) => previous.filter((group) => group._id !== activeGroup._id));
      selectedGroupRef.current = null;
      setActiveGroupId(null);
      setViewMode('hub');
      setDialog(null);
      showToast('You left the group', 'success');
    } catch (error) {
      showToast(getErrorMessage(error, 'Could not leave this group'));
    }
  };

  const handleImageSelect = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type)) {
      showToast("This image format isn't supported. Choose a JPG, PNG, GIF, or WebP image.");
      event.target.value = '';
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      showToast('This image is larger than 1.5 MB. Choose a smaller image.');
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string' || !reader.result.startsWith('data:image/')) {
        showToast("The image couldn't be read. Try selecting it again or choose another image.");
        event.target.value = '';
        return;
      }
      setImagePreview(reader.result);
    };
    reader.onerror = () => {
      showToast("The image couldn't be read from this device. Try another image.");
      event.target.value = '';
    };
    reader.readAsDataURL(file);
  };

  const sendMessage = () => {
    const text = message.trim();
    if (!text && !imagePreview) return;
    const socket = socketRef.current;
    if (!socket?.connected)
      return showToast(
        "Message wasn't sent because chat is disconnected. Check your connection and try again."
      );
    const mentions = messageMentions.map((person) => person._id);
    const eventName = activeGroup ? 'campus_group_message' : 'campus_message';
    const payload = activeGroup
      ? { groupId: activeGroup._id, text, image: imagePreview, mentions }
      : { text, image: imagePreview, mentions };
    socket.timeout(30000).emit(eventName, payload, (timeoutError, result) => {
      if (timeoutError) {
        const reason = imagePreview
          ? "Image wasn't uploaded: the chat server did not confirm saving it within 30 seconds."
          : "Message wasn't sent: the chat server did not respond within 30 seconds.";
        return showToast(reason);
      }
      if (!result?.ok) return showToast(result?.message || "Message couldn't be sent. Please try again.");
      setMessage('');
      setMessageMentions([]);
      setMentionQuery(null);
      setImagePreview(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    });
  };

  const handleMessageChange = (event) => {
    const value = event.target.value;
    const cursor = event.target.selectionStart ?? value.length;
    setMessage(value);
    setMessageMentions((previous) =>
      previous.filter((person) => value.includes(`@${person.fullname}`))
    );
    const beforeCursor = value.slice(0, cursor);
    const match = beforeCursor.match(/(?:^|[\s([{])@([^\s@]{0,50})$/);
    if (!match) {
      mentionRangeRef.current = null;
      setMentionQuery(null);
      return;
    }
    const query = match[1];
    const start = cursor - query.length - 1;
    mentionRangeRef.current = { start, end: cursor };
    setMentionQuery(query);
  };

  const chooseMention = (person) => {
    const range = mentionRangeRef.current;
    if (!range) return;
    const token = `@${person.fullname}`;
    const nextText = `${message.slice(0, range.start)}${token} ${message.slice(range.end)}`;
    const nextCursor = range.start + token.length + 1;
    setMessage(nextText);
    setMessageMentions((previous) =>
      previous.some((item) => item._id === person._id) ? previous : [...previous, person]
    );
    setMentionQuery(null);
    mentionRangeRef.current = null;
    window.requestAnimationFrame(() => {
      messageInputRef.current?.focus();
      messageInputRef.current?.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const messageAction = (action, msg, extra = {}) => {
    const socket = socketRef.current;
    if (activeGroup) {
      socket?.emit(`campus_group_message_${action}`, {
        groupId: activeGroup._id,
        messageId: msg._id,
        ...extra,
      });
    } else if (action === 'edit') {
      socket?.emit('campus_message_edit', { messageId: msg._id, ...extra });
    } else if (action === 'unsend') {
      socket?.emit('campus_message_unsend', { messageId: msg._id });
    } else if (action === 'react') {
      socket?.emit('campus_message_react', { messageId: msg._id, ...extra });
    }
  };

  const editMessage = (msg) => {
    const nextText = window.prompt('Edit your message', msg.text || '');
    if (!nextText?.trim()) return;
    messageAction('edit', msg, { text: nextText.trim() });
  };

  const groupItemSummary = (group) => {
    const memberCount = group.members.length;
    return `${memberCount} member${memberCount === 1 ? '' : 's'} · ${
      group.members.some((member) => member.role === 'Faculty') ? 'students & faculty' : 'students'
    }`;
  };

  const unreadBadge = (key) => {
    const count = unreadCounts[key] || 0;
    return count > 0 ? (
      <span
        className="campus-unread-badge"
        aria-label={`${count} unread message${count === 1 ? '' : 's'}`}
      >
        {count > 99 ? '99+' : count}
      </span>
    ) : null;
  };

  return (
    <AppLayout profile={profile} variant={viewMode === 'chat' ? 'full' : 'default'}>
      {toast && (
        <div role="status" className={`campus-toast ${toast.type}`}>
          {toast.text}
        </div>
      )}

      {viewMode === 'hub' ? (
        <>
          <PageHeader
            title="Campus Connect"
            subtitle="Role-separated campus lounges and official APSIT club group chats. Student and faculty conversations stay separate; mixed collaboration happens inside explicit clubs."
          />

          <section className="cc-section" aria-label="Role-Separated Lounges">
            <div className="cc-section-header">
              <h2 className="cc-section-title">Role-Separated Lounges</h2>
            </div>

            <div className="cc-grid-two">
              <LoungeCard
                icon={isStudentUser ? <GraduationCapIcon size={20} /> : <LockIcon size={20} />}
                title="Student Lounge"
                subtitle="Students Only · Verified"
                badgeText={
                  isStudentUser
                    ? (unreadCounts.lounge || 0) > 0
                      ? `${unreadCounts.lounge} unread`
                      : null
                    : 'Restricted'
                }
                badgeVariant={isStudentUser ? 'soft-red' : 'default'}
                description="Peer-only space for APSIT students across all departments—notes exchange, exam prep, hostel/commute tips, and canteen updates."
                metaText={
                  isStudentUser
                    ? loungeParticipantCount > 0
                      ? `${loungeParticipantCount} active participants`
                      : 'Verified APSIT students'
                    : 'Verified student accounts'
                }
                buttonLabel="Enter Student Lounge"
                restricted={!isStudentUser}
                restrictedLabel="Student access only"
                onEnter={openLounge}
              />

              <LoungeCard
                icon={isFacultyUser ? <GraduationCapIcon size={20} /> : <LockIcon size={20} />}
                title="Faculty Lounge"
                subtitle="Faculty Only · Separated"
                badgeText={
                  isFacultyUser
                    ? (unreadCounts.lounge || 0) > 0
                      ? `${unreadCounts.lounge} unread`
                      : 'Verified'
                    : 'Restricted'
                }
                badgeVariant={isFacultyUser && (unreadCounts.lounge || 0) > 0 ? 'soft-red' : 'default'}
                description="Dedicated space for APSIT teaching faculty and department heads. Strictly separated from student channels; accessible with a verified faculty account."
                metaText={
                  isFacultyUser
                    ? loungeParticipantCount > 0
                      ? `${loungeParticipantCount} active faculty`
                      : 'Verified APSIT faculty'
                    : 'Faculty members only'
                }
                buttonLabel="Enter Faculty Lounge"
                restricted={!isFacultyUser}
                restrictedLabel="Faculty access only"
                onEnter={openLounge}
              />
            </div>
          </section>

          <section className="cc-section" aria-label="Campus Clubs & Societies">
            <div className="cc-section-header">
              <h2 className="cc-section-title">Campus Clubs &amp; Societies</h2>
              <div className="cc-section-note-wrap">
                <span className="cc-section-note">Mixed student &amp; faculty advisor groups</span>
                <SecondaryButton onClick={openCreateDialog}>
                  <PlusIcon size={14} />
                  <span>Create group</span>
                </SecondaryButton>
              </div>
            </div>

            {loadingGroups ? (
              <LoadingState message="Loading your clubs and group chats…" />
            ) : groups.length === 0 ? (
              <EmptyState
                title="No club or group chats yet"
                description="Create a club, project, or study group chat to collaborate with students and faculty advisors."
                action={
                  <SecondaryButton onClick={openCreateDialog}>
                    <PlusIcon size={14} />
                    <span>Create group chat</span>
                  </SecondaryButton>
                }
              />
            ) : (
              <div className="cc-grid-two">
                {groups.map((group) => {
                  const facultyCount = group.members.filter(
                    (member) => member.role === 'Faculty' || member.role === 'Admin'
                  ).length;
                  const groupMsgs = groupMessagesById[group._id] || [];
                  const latestLoaded = [...groupMsgs].reverse().find((m) => !m.unsent);
                  const latestSummary = group.lastMessage;
                  const previewSender = latestLoaded?.senderName || latestSummary?.senderName;
                  const previewText = latestLoaded
                    ? latestLoaded.text ||
                      (latestLoaded.image || latestLoaded.hasImage ? 'Shared an image' : '')
                    : latestSummary?.text || (latestSummary?.hasImage ? 'Shared an image' : '');
                  const previewDesc =
                    previewSender && previewText
                      ? `${previewSender}: ${previewText}`
                      : `Private group chat for ${group.name}. Coordinate sessions, projects, and club announcements.`;

                  return (
                    <ClubCard
                      key={group._id}
                      name={group.name}
                      subtitle={
                        facultyCount > 0
                          ? 'Students & Faculty Advisor'
                          : 'Students · Club & Project Group'
                      }
                      description={previewDesc}
                      unreadCount={unreadCounts[group._id] || 0}
                      memberCount={group.members.length}
                      facultyCount={facultyCount}
                      onOpenChat={() => openGroup(group)}
                    />
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          <div className="cc-chat-topbar">
            <button
              type="button"
              className="cc-back-link"
              onClick={() => setViewMode('hub')}
            >
              ‹ Back to lounges &amp; clubs
            </button>
            <SecondaryButton onClick={openCreateDialog}>
              <PlusIcon size={14} />
              <span>New group</span>
            </SecondaryButton>
          </div>

          <div className="campus-connect-workspace">
            <aside className="campus-chat-list">
              <div className="campus-list-heading">
                <div>
                  <p className="campus-kicker">Your Conversations</p>
                  <h2>Chats</h2>
                </div>
                <button
                  className="campus-new-group"
                  type="button"
                  onClick={openCreateDialog}
                  aria-label="Create group chat"
                  title="Create group chat"
                >
                  +
                </button>
              </div>

              <button
                className={`campus-chat-entry ${!activeGroup ? 'active' : ''}`}
                type="button"
                onClick={openLounge}
              >
                <span className="campus-room-icon lounge-icon">◉</span>
                <span className="campus-chat-entry-copy">
                  <b>{userRole} Campus Lounge</b>
                  <small>Role-separated lounge</small>
                </span>
                {unreadBadge('lounge')}
              </button>

              <div className="campus-groups-heading">
                <span>CLUBS &amp; GROUPS</span>
                <button type="button" onClick={openCreateDialog}>
                  Create
                </button>
              </div>

              {loadingGroups && <p className="campus-empty-groups">Loading your groups…</p>}
              {!loadingGroups && groups.length === 0 && (
                <p className="campus-empty-groups">
                  No group chats yet. Create one to coordinate with a club or team.
                </p>
              )}

              <div className="campus-groups-list">
                {groups.map((group) => (
                  <button
                    className={`campus-chat-entry ${activeGroupId === group._id ? 'active' : ''}`}
                    type="button"
                    key={group._id}
                    onClick={() => openGroup(group)}
                  >
                    <span className="campus-room-icon group-icon">♧</span>
                    <span className="campus-chat-entry-copy">
                      <b>{group.name}</b>
                      <small>{groupItemSummary(group)}</small>
                    </span>
                    {unreadBadge(group._id)}
                  </button>
                ))}
              </div>

              <div className="campus-list-footnote">
                Group chats can include students and faculty. Only members can read them.
              </div>
            </aside>

            <section
              className="campus-chat-panel"
              aria-label={activeGroup ? `${activeGroup.name} chat` : 'Campus lounge chat'}
            >
              <div className="campus-room-header">
                <span className={`campus-room-icon ${activeGroup ? 'group-icon' : 'lounge-icon'}`}>
                  {activeGroup ? '♧' : '◉'}
                </span>
                <div className="campus-room-title">
                  <h2>{activeGroup?.name || `${userRole} Lounge`}</h2>
                  <p>
                    {activeGroup
                      ? `${activeGroup.members.length} members · mixed-role group chat`
                      : 'Campus-wide lounge · strictly separated by account role'}
                  </p>
                </div>
                {(unreadCounts[activeChatKey] || 0) > 0 && (
                  <span className="campus-header-unread" aria-live="polite">
                    {unreadCounts[activeChatKey] > 99 ? '99+' : unreadCounts[activeChatKey]} new
                  </span>
                )}
                {activeGroup && (
                  <button
                    className="campus-members-button"
                    type="button"
                    onClick={openMembersDialog}
                  >
                    Members · {activeGroup.members.length}
                  </button>
                )}
              </div>

              <div
                className="campus-messages"
                ref={messagesPaneRef}
                onScroll={(event) => {
                  const pane = event.currentTarget;
                  shouldAutoScrollRef.current =
                    pane.scrollHeight - pane.scrollTop - pane.clientHeight < 100;
                  if (shouldAutoScrollRef.current) markChatRead(activeChatKeyRef.current);
                }}
                aria-live="polite"
              >
                {activeGroup &&
                  loadingGroupId === activeGroup._id &&
                  visibleMessages.length === 0 && (
                    <div className="campus-empty-chat">
                      <span className="campus-chat-spinner" />
                      <b>Loading messages…</b>
                    </div>
                  )}

                {visibleMessages.length === 0 && loadingGroupId !== activeGroup?._id && (
                  <div className="campus-empty-chat">
                    <span>{activeGroup ? '♧' : '✦'}</span>
                    <b>
                      {activeGroup ? 'Start the group conversation' : 'Say hello to your campus'}
                    </b>
                    <p>
                      {activeGroup
                        ? "Messages here are shared with this group's members only."
                        : 'This lounge is visible to verified users with your same account role.'}
                    </p>
                  </div>
                )}

                {visibleMessages.map((msg, index) => {
                  const isMine = String(msg.senderId) === myId;
                  const image = msg.image || msg.imageUrl;
                  return (
                    <div key={msg._id || index} className={`campus-row ${isMine ? 'mine' : 'theirs'}`}>
                      <button
                        type="button"
                        className="campus-sender-name"
                        onClick={() => msg.senderId && nav(`/profile/${msg.senderId}`)}
                      >
                        {msg.senderName || (isMine ? 'You' : 'Campus user')}
                        {activeGroup && <span>{msg.senderRole}</span>}
                      </button>
                      <div className="campus-message-content">
                        <div className="campus-bubble">
                          {msg.unsent ? (
                            <p className="campus-unsent">Message unsent</p>
                          ) : image ? (
                            <img src={image} alt="Chat attachment" className="campus-bubble-image" />
                          ) : msg.hasImage ? (
                            <div className="campus-image-loading">Loading image…</div>
                          ) : null}
                          {!msg.unsent && msg.text && (
                            <p className="campus-bubble-text">
                              {renderMessageText(msg.text, msg.mentions)}
                              {msg.editedAt && <small> (edited)</small>}
                            </p>
                          )}
                        </div>
                        {!msg.unsent && (
                          <details className="campus-message-menu">
                            <summary aria-label="Message options">⋮</summary>
                            <div className="campus-menu-items">
                              {isMine && msg.text && (
                                <button type="button" onClick={() => editMessage(msg)}>
                                  Edit message
                                </button>
                              )}
                              {isMine && (
                                <button type="button" onClick={() => messageAction('unsend', msg)}>
                                  Unsend message
                                </button>
                              )}
                              <div className="campus-reaction-options">
                                {['👍', '❤️', '😂', '😮', '😢', '🎉'].map((emoji) => (
                                  <button
                                    type="button"
                                    key={emoji}
                                    aria-label={`React ${emoji}`}
                                    onClick={() => messageAction('react', msg, { emoji })}
                                  >
                                    {emoji}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </details>
                        )}
                      </div>
                      {Object.entries(msg.reactions || {}).length > 0 && (
                        <div className="campus-reactions">
                          {Object.entries(msg.reactions).map(([emoji, users]) => (
                            <span key={emoji}>
                              {emoji} {users.length}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                <div ref={endRef} />
              </div>

              <div className="campus-composer-wrap">
                {mentionQuery !== null && (
                  <div className="campus-mention-picker" role="listbox" aria-label="Mention a chat member">
                    {searchingMentions ? (
                      <p>Finding people…</p>
                    ) : mentionResults.length ? (
                      mentionResults.map((person) => (
                        <button
                          type="button"
                          role="option"
                          key={person._id}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => chooseMention(person)}
                        >
                          <Avatar person={person} />
                          <span>
                            <b>{person.fullname}</b>
                            <small>
                              {person.role}
                              {person.department ? ` · ${person.department}` : ''}
                            </small>
                          </span>
                        </button>
                      ))
                    ) : (
                      <p>No matching chat members</p>
                    )}
                  </div>
                )}

                {imagePreview && (
                  <div className="campus-image-preview-bar">
                    <div className="campus-image-preview-item">
                      <img src={imagePreview} alt="Selected preview" />
                      <button
                        type="button"
                        onClick={() => {
                          setImagePreview(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                      >
                        ×
                      </button>
                    </div>
                    <span>Image attached · add a caption below</span>
                  </div>
                )}

                <div className="campus-input-row">
                  <button
                    type="button"
                    className="campus-plus-btn"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Attach image"
                  >
                    +
                  </button>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/gif,image/webp"
                    ref={fileInputRef}
                    onChange={handleImageSelect}
                    hidden
                  />
                  <input
                    type="text"
                    ref={messageInputRef}
                    maxLength={2000}
                    placeholder={
                      imagePreview
                        ? 'Write a caption for this image…'
                        : activeGroup
                        ? `Message ${activeGroup.name}… (type @ to mention)`
                        : 'Say something… (type @ to mention)'
                    }
                    value={message}
                    onChange={handleMessageChange}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && mentionQuery === null) sendMessage();
                    }}
                  />
                  <button className="campus-send-btn" type="button" onClick={sendMessage}>
                    Send
                  </button>
                </div>
              </div>
            </section>
          </div>
        </>
      )}

      {dialog === 'create' && (
        <div
          className="campus-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null);
          }}
        >
          <form className="campus-group-modal" onSubmit={createGroup}>
            <button
              className="campus-modal-close"
              type="button"
              onClick={() => setDialog(null)}
              aria-label="Close"
            >
              ×
            </button>
            <p className="campus-kicker">NEW CLUB OR GROUP CHAT</p>
            <h2>Create a group chat</h2>
            <p className="campus-modal-copy">
              Start a club, project, or event chat. You&apos;ll be its first admin.
            </p>
            <label className="campus-field-label">
              Group name
              <input
                autoFocus
                maxLength={60}
                value={groupName}
                onChange={(event) => setGroupName(event.target.value)}
                placeholder="e.g. CodeCell APSIT"
                required
              />
            </label>
            <label className="campus-field-label">
              Add students or faculty
              <input
                value={memberSearch}
                onChange={(event) => setMemberSearch(event.target.value)}
                placeholder="Search by name or email"
              />
            </label>
            {selectedPeople.length > 0 && (
              <div className="campus-selected-people">
                {selectedPeople.map((person) => (
                  <button
                    type="button"
                    key={person._id}
                    onClick={() => toggleSelectedPerson(person)}
                  >
                    {person.fullname} ×
                  </button>
                ))}
              </div>
            )}
            <PeopleResults
              people={memberResults}
              selected={selectedPeople}
              loading={searchingPeople}
              searched={memberSearch.trim().length >= 2}
              onToggle={toggleSelectedPerson}
            />
            <div className="campus-modal-footer">
              <span>{selectedPeople.length} selected</span>
              <button
                className="campus-primary-btn"
                type="submit"
                disabled={saving || !groupName.trim() || selectedPeople.length === 0}
              >
                {saving ? 'Creating…' : 'Create group'}
              </button>
            </div>
          </form>
        </div>
      )}

      {dialog === 'members' && activeGroup && (
        <div
          className="campus-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null);
          }}
        >
          <section className="campus-group-modal campus-members-modal">
            <button
              className="campus-modal-close"
              type="button"
              onClick={() => setDialog(null)}
              aria-label="Close"
            >
              ×
            </button>
            <p className="campus-kicker">GROUP MEMBERS</p>
            <h2>{activeGroup.name}</h2>
            <p className="campus-modal-copy">
              {activeGroup.members.length} people · students and faculty can participate together.
            </p>
            <div className="campus-members-toolbar">
              <button
                type="button"
                className="campus-add-people-toggle"
                disabled={!isGroupAdmin}
                title={
                  isGroupAdmin
                    ? 'Search for people and add them to this group'
                    : 'Only group admins can add people'
                }
                onClick={() => isGroupAdmin && setShowAddPeople((visible) => !visible)}
              >
                {showAddPeople ? '× Close add people' : '+ Add people'}
              </button>
              {!isGroupAdmin && <span>Only group admins can add people.</span>}
            </div>
            <div className="campus-member-list">
              {activeGroup.members.map((member) => (
                <div className="campus-member-row" key={member.userId}>
                  <Avatar person={member} />
                  <div className="campus-member-copy">
                    <b>
                      {member.fullname}
                      {member.userId === myId ? ' (you)' : ''}
                    </b>
                    <small>
                      {member.role}
                      {member.department ? ` · ${member.department}` : ''}
                    </small>
                  </div>
                  <span className={`campus-role-badge ${member.groupRole}`}>
                    {member.groupRole === 'admin' ? 'Admin' : 'Member'}
                  </span>
                  {isGroupAdmin && member.userId !== myId && (
                    <details className="campus-member-actions">
                      <summary aria-label={`Manage ${member.fullname}`}>⋯</summary>
                      <div className="campus-menu-items">
                        <button
                          type="button"
                          onClick={() =>
                            changeMemberRole(
                              member,
                              member.groupRole === 'admin' ? 'member' : 'admin'
                            )
                          }
                        >
                          {member.groupRole === 'admin'
                            ? 'Remove admin role'
                            : 'Make group admin'}
                        </button>
                        <button
                          className="danger"
                          type="button"
                          onClick={() => removeMember(member)}
                        >
                          Remove from group
                        </button>
                      </div>
                    </details>
                  )}
                </div>
              ))}
            </div>
            {isGroupAdmin && showAddPeople && (
              <div className="campus-add-members">
                <label className="campus-field-label">
                  Search people to add
                  <input
                    autoFocus
                    value={memberSearch}
                    onChange={(event) => setMemberSearch(event.target.value)}
                    placeholder="Search by name or email"
                  />
                </label>
                {selectedPeople.length > 0 && (
                  <div className="campus-selected-people">
                    {selectedPeople.map((person) => (
                      <button
                        type="button"
                        key={person._id}
                        onClick={() => toggleSelectedPerson(person)}
                      >
                        {person.fullname} ×
                      </button>
                    ))}
                  </div>
                )}
                <PeopleResults
                  people={memberResults.filter(
                    (person) =>
                      !activeGroup.members.some((member) => member.userId === person._id)
                  )}
                  selected={selectedPeople}
                  loading={searchingPeople}
                  searched={memberSearch.trim().length >= 2}
                  onToggle={toggleSelectedPerson}
                />
                {selectedPeople.length > 0 && (
                  <button
                    className="campus-primary-btn campus-add-selected"
                    type="button"
                    onClick={addSelectedMembers}
                    disabled={saving}
                  >
                    {saving
                      ? 'Adding…'
                      : `Add ${selectedPeople.length} member${
                          selectedPeople.length === 1 ? '' : 's'
                        }`}
                  </button>
                )}
              </div>
            )}
            <div className="campus-modal-footer">
              <button className="campus-leave-btn" type="button" onClick={leaveGroup}>
                Leave group
              </button>
              <button
                className="campus-secondary-btn"
                type="button"
                onClick={() => setDialog(null)}
              >
                Done
              </button>
            </div>
          </section>
        </div>
      )}
    </AppLayout>
  );
}

function PeopleResults({ people, selected, loading, searched, onToggle }) {
  if (loading)
    return (
      <div className="campus-search-results">
        <span className="campus-search-message">Searching campus members…</span>
      </div>
    );
  if (!people.length)
    return searched ? (
      <div className="campus-search-results">
        <span className="campus-search-message">No matching students or faculty found.</span>
      </div>
    ) : null;
  return (
    <div className="campus-search-results">
      {people.map((person) => {
        const isSelected = selected.some((item) => item._id === person._id);
        return (
          <button
            className={`campus-person-result ${isSelected ? 'selected' : ''}`}
            type="button"
            key={person._id}
            onClick={() => onToggle(person)}
          >
            <Avatar person={person} />
            <span>
              <b>{person.fullname}</b>
              <small>
                {person.role}
                {person.department ? ` · ${person.department}` : ''}
              </small>
            </span>
            <i>{isSelected ? '✓' : '+'}</i>
          </button>
        );
      })}
    </div>
  );
}

export default CampusConnect;
