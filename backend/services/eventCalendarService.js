const { ObjectId } = require("mongodb");

const DEADLINE_PRESET_MS = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "3d": 3 * 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

function parseValidDate(value) {
  if (value === undefined || value === null || value === "") return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Resolve server-side UTC poll deadline from preset or custom ISO timestamp.
 */
function parseAndValidatePoll(rawPoll, { now = new Date() } = {}) {
  if (rawPoll === undefined || rawPoll === null || rawPoll === "") {
    return { valid: true, poll: null };
  }

  let parsed = rawPoll;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return { valid: false, error: "Poll data is invalid." };
    }
  }

  if (parsed === null || parsed === "") {
    return { valid: true, poll: null };
  }
  if (typeof parsed !== "object") {
    return { valid: false, error: "Poll data is invalid." };
  }

  const question =
    typeof parsed.question === "string" ? parsed.question.trim().slice(0, 240) : "";
  const options = Array.isArray(parsed.options) ? parsed.options : [];
  if (
    !question ||
    options.length < 2 ||
    options.length > 6 ||
    options.some((opt) => typeof opt?.text !== "string" || !opt.text.trim())
  ) {
    return {
      valid: false,
      error: "Polls need a question and 2 to 6 non-empty options.",
    };
  }

  const preset =
    typeof parsed.deadlinePreset === "string"
      ? parsed.deadlinePreset.trim().toLowerCase()
      : "";
  let deadline = null;

  if (preset === "none") {
    deadline = null;
  } else if (Object.prototype.hasOwnProperty.call(DEADLINE_PRESET_MS, preset)) {
    deadline = new Date(now.getTime() + DEADLINE_PRESET_MS[preset]);
  } else if (preset === "custom") {
    const customDate = parseValidDate(parsed.deadline);
    if (!customDate) {
      return { valid: false, error: "Please choose a valid custom deadline date and time." };
    }
    if (customDate.getTime() <= now.getTime()) {
      return { valid: false, error: "Poll deadline must be in the future." };
    }
    deadline = customDate;
  } else if (parsed.deadline !== undefined) {
    if (parsed.deadline === null || parsed.deadline === "") {
      deadline = null;
    } else {
      const candidate = parseValidDate(parsed.deadline);
      if (!candidate) {
        return { valid: false, error: "Invalid poll deadline date and time." };
      }
      if (candidate.getTime() <= now.getTime()) {
        return { valid: false, error: "Poll deadline must be in the future." };
      }
      deadline = candidate;
    }
  } else {
    return { valid: false, error: "Please select a voting deadline option." };
  }

  return {
    valid: true,
    poll: {
      question,
      options: options.map((opt) => ({
        text: opt.text.trim().slice(0, 120),
        votes: [],
      })),
      deadline,
      deadlinePreset: preset || (deadline ? "custom" : "none"),
      ...(typeof parsed.scheduleWinner === "boolean"
        ? { scheduleWinner: parsed.scheduleWinner }
        : {}),
      closed: false,
      closedAt: null,
      winningOptionText: null,
      calendarEventId: null,
    },
  };
}

/**
 * Parse and validate optional event details attached either to a poll or an announcement post.
 */
function parseAndValidateEventDetails(
  body = {},
  { isAnnouncement = false, requireFuture = isAnnouncement, now = new Date() } = {}
) {
  const hasEventRaw =
    body.hasEventDetails === true ||
    body.hasEventDetails === "true" ||
    Boolean(body.eventStart) ||
    Boolean(body.eventDate);

  if (!hasEventRaw) {
    return { valid: true, eventDetails: null };
  }

  const eventTitle =
    typeof body.eventTitle === "string" ? body.eventTitle.trim().slice(0, 140) : "";
  if (isAnnouncement && !eventTitle) {
    return { valid: false, error: "Please enter an event title." };
  }

  const startRaw = body.eventStart || body.eventDate;
  const eventStart = parseValidDate(startRaw);
  if (!eventStart) {
    return { valid: false, error: "Please select a valid event date and start time." };
  }
  if (requireFuture && eventStart.getTime() <= now.getTime()) {
    return { valid: false, error: "Event start date and time must be in the future." };
  }

  let eventEnd = null;
  if (body.eventEnd) {
    eventEnd = parseValidDate(body.eventEnd);
    if (!eventEnd) {
      return { valid: false, error: "Please enter a valid event end date and time." };
    }
    if (eventEnd.getTime() <= eventStart.getTime()) {
      return { valid: false, error: "Event end time must be after the start time." };
    }
  }

  const eventLocation =
    typeof body.eventLocation === "string"
      ? body.eventLocation.trim().slice(0, 200)
      : typeof body.location === "string"
      ? body.location.trim().slice(0, 200)
      : "";

  if (!eventLocation) {
    return { valid: false, error: "Please enter an event location or meeting link." };
  }

  const eventDescription =
    typeof body.eventDescription === "string"
      ? body.eventDescription.trim().slice(0, 1000)
      : "";

  return {
    valid: true,
    eventDetails: {
      eventTitle,
      eventStart,
      eventEnd,
      eventLocation,
      eventDescription,
    },
  };
}

function isPollClosed(poll, now = new Date()) {
  if (!poll) return false;
  if (poll.closed === true) return true;
  const deadline = parseValidDate(poll.deadline);
  if (!deadline) return false;
  return now.getTime() >= deadline.getTime();
}

function pickWinningOption(poll) {
  const options = Array.isArray(poll?.options) ? poll.options : [];
  let bestOption = null;
  let bestVotes = 0;

  // Strict > preserves tie-breaking by option created first (lowest index).
  for (const option of options) {
    const count = Array.isArray(option?.votes) ? option.votes.length : 0;
    if (count > bestVotes) {
      bestVotes = count;
      bestOption = option;
    }
  }

  if (!bestOption || bestVotes <= 0) return null;
  return {
    text: String(bestOption.text || "").trim(),
    voteCount: bestVotes,
  };
}

/**
 * Idempotently create a single public calendar event from a closed/expired poll
 * that has associated event details and at least 1 vote.
 */
async function ensureWinningCalendarEventForPoll({
  post,
  getPostCollec,
  getCalendarEventCollec,
  now = new Date(),
}) {
  if (!post?.poll || !isPollClosed(post.poll, now)) {
    return null;
  }
  if (post.poll.scheduleWinner === false) {
    return null;
  }

  const eventStart = parseValidDate(post.eventDetails?.eventStart || post.eventDate);
  if (!eventStart) {
    return null;
  }

  const winner = pickWinningOption(post.poll);
  if (!winner || !winner.text) {
    return null;
  }

  const calendarCollec = getCalendarEventCollec();
  const postCollec = getPostCollec();

  const existing = await calendarCollec.findOne({ pollPostId: post._id });
  if (existing) {
    if (
      post.poll.winningOptionText !== existing.title ||
      String(post.poll.calendarEventId || "") !== String(existing._id)
    ) {
      await postCollec.updateOne(
        { _id: post._id },
        {
          $set: {
            "poll.winningOptionText": existing.title,
            "poll.calendarEventId": existing._id,
            ...(post.poll.deadline && post.poll.closed !== true
              ? { "poll.closed": true, "poll.closedAt": now }
              : {}),
          },
        }
      );
    }
    return existing;
  }

  const newEvent = {
    title: winner.text,
    eventStart,
    eventEnd: parseValidDate(post.eventDetails?.eventEnd) || null,
    location:
      (post.eventDetails?.eventLocation || post.location || "").trim() ||
      "Campus",
    description:
      (post.eventDetails?.eventDescription || post.caption || "").trim(),
    sourceType: "poll",
    pollPostId: post._id,
    pollCreatorId: post.authorId || null,
    pollCreatorRole: post.authorRole || "Student",
    pollQuestion: post.poll.question || "",
    createdBy: post.authorId || null,
    createdByName: post.authorName || "Campus user",
    createdByRole: post.authorRole || "Student",
    isPrivateSource: false,
    createdAt: now,
  };

  let createdEvent = null;
  try {
    const insertRes = await calendarCollec.insertOne(newEvent);
    createdEvent = { ...newEvent, _id: insertRes.insertedId };
  } catch (err) {
    if (err?.code === 11000) {
      createdEvent = await calendarCollec.findOne({ pollPostId: post._id });
    } else {
      throw err;
    }
  }

  if (createdEvent) {
    await postCollec.updateOne(
      { _id: post._id },
      {
        $set: {
          "poll.winningOptionText": createdEvent.title,
          "poll.calendarEventId": createdEvent._id,
          ...(post.poll.closed !== true
            ? { "poll.closed": true, "poll.closedAt": now }
            : {}),
        },
      }
    );
  }

  return createdEvent;
}

function serializePollPost(post, now = new Date()) {
  if (!post?.poll) return post;
  const deadline = parseValidDate(post.poll.deadline);
  const closed = isPollClosed(post.poll, now);
  return {
    ...post,
    poll: {
      ...post.poll,
      deadline: deadline ? deadline.toISOString() : null,
      closed,
      isExpired: closed,
    },
  };
}

/**
 * Cast or update a vote atomically using a unique compound index on (pollId, userId).
 * - Rejects closed/expired polls with 403 "Voting has ended for this poll."
 * - Rejects concurrent duplicate votes or repeat votes on the same option with 409.
 * - Allows changing selection from one option to another while maintaining 1 vote doc per (pollId, userId).
 */
async function castPollVote({
  post,
  userId,
  optionIndex,
  getPostCollec,
  getPollVoteCollec,
  now = new Date(),
}) {
  if (!post?.poll || !Array.isArray(post.poll.options)) {
    return { status: 400, error: "This post has no poll" };
  }

  if (isPollClosed(post.poll, now)) {
    return { status: 403, error: "Voting has ended for this poll." };
  }

  if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= post.poll.options.length) {
    return { status: 400, error: "Invalid option index" };
  }

  const pollVoteCollec = getPollVoteCollec();
  const postCollec = getPostCollec();
  const uidStr = String(userId);
  const previousOptionIndex = post.poll.options.findIndex((opt) =>
    (opt?.votes || []).some((id) => String(id) === uidStr)
  );

  // Backfill legacy vote records cleanly if the user voted before pollVotes existed.
  if (previousOptionIndex !== -1) {
    const existingDoc = await pollVoteCollec.findOne({ pollId: post._id, userId: uidStr });
    if (!existingDoc) {
      try {
        await pollVoteCollec.insertOne({
          pollId: post._id,
          userId: uidStr,
          optionIndex: previousOptionIndex,
          createdAt: now,
        });
      } catch (err) {
        if (err?.code !== 11000) throw err;
      }
    }
  }

  let insertedNew = false;
  try {
    await pollVoteCollec.insertOne({
      pollId: post._id,
      userId: uidStr,
      optionIndex,
      createdAt: now,
    });
    insertedNew = true;
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }

  if (!insertedNew) {
    const existingVote = await pollVoteCollec.findOne({ pollId: post._id, userId: uidStr });
    if (!existingVote || existingVote.optionIndex === optionIndex) {
      return {
        status: 409,
        error: "You have already voted for this option.",
      };
    }

    const switchRes = await pollVoteCollec.findOneAndUpdate(
      { pollId: post._id, userId: uidStr, optionIndex: existingVote.optionIndex },
      { $set: { optionIndex, updatedAt: now } }
    );
    const updatedDoc = switchRes && switchRes.value !== undefined ? switchRes.value : switchRes;
    if (!updatedDoc) {
      return { status: 409, error: "Concurrent vote detected. Please try again." };
    }
  }

  const updatedOptions = post.poll.options.map((opt, idx) => {
    const filtered = (opt.votes || []).filter((id) => String(id) !== uidStr);
    if (idx === optionIndex) filtered.push(uidStr);
    return { ...opt, votes: filtered };
  });

  await postCollec.updateOne(
    { _id: post._id },
    { $set: { "poll.options": updatedOptions } }
  );

  const refreshed = await postCollec.findOne({ _id: post._id });
  return {
    status: 200,
    options: refreshed?.poll?.options || updatedOptions,
    poll: serializePollPost(refreshed || { ...post, poll: { ...post.poll, options: updatedOptions } }, now).poll,
  };
}

/**
 * Close a poll manually (creator only) and generate a calendar event if applicable.
 */
async function closePollManually({
  post,
  userId,
  getPostCollec,
  getPollVoteCollec,
  getCalendarEventCollec,
  now = new Date(),
}) {
  if (!post?.poll) {
    return { status: 400, error: "This post does not have a poll." };
  }
  if (String(post.authorId) !== String(userId)) {
    return { status: 403, error: "Only the poll creator can close this poll." };
  }

  const postCollec = getPostCollec();
  const calendarCollec = getCalendarEventCollec();
  await postCollec.updateOne(
    { _id: post._id },
    { $set: { "poll.closed": true, "poll.closedAt": now } }
  );

  const updatedPost = (await postCollec.findOne({ _id: post._id })) || {
    ...post,
    poll: { ...post.poll, closed: true, closedAt: now },
  };
  let calendarEvent = await ensureWinningCalendarEventForPoll({
    post: updatedPost,
    getPostCollec,
    getCalendarEventCollec,
    now,
  });

  if (calendarEvent) {
    await calendarCollec.updateOne(
      { _id: calendarEvent._id },
      { $set: { pollDeleted: true, pollQuestion: post.poll?.question || "" } }
    );
    calendarEvent = await calendarCollec.findOne({ _id: calendarEvent._id });
  }

  await postCollec.deleteOne({ _id: post._id });
  if (typeof getPollVoteCollec === "function") {
    await getPollVoteCollec().deleteMany({ pollId: post._id });
  }

  return {
    status: 200,
    deleted: true,
    post: serializePollPost(updatedPost, now),
    calendarEvent,
  };
}

const cleanupInFlightByCollec = new WeakMap();

/**
 * Once a scheduled poll deadline has passed or a poll was manually closed,
 * generate its winning calendar event (if event-linked and >= 1 vote) and delete the poll.
 */
async function cleanupExpiredDeadlinePolls({
  getPostCollec,
  getPollVoteCollec,
  getCalendarEventCollec,
  now = new Date(),
}) {
  const postCollec = getPostCollec();
  const existing = cleanupInFlightByCollec.get(postCollec);
  if (existing) {
    return existing;
  }

  const runCleanup = (async () => {
    const pollVoteCollec = getPollVoteCollec();
    const calendarCollec = getCalendarEventCollec();

    const expiredPolls = await postCollec
      .find(
        {
          $or: [
            { "poll.closed": true },
            { "poll.deadline": { $ne: null, $lte: now } },
          ],
        },
        { projection: { images: 0, authorPhoto: 0, comments: 0 } }
      )
      .limit(100)
      .toArray();

    let deletedCount = 0;
    for (const post of expiredPolls) {
      const generated = await ensureWinningCalendarEventForPoll({
        post,
        getPostCollec,
        getCalendarEventCollec,
        now,
      });
      if (generated) {
        await calendarCollec.updateOne(
          { _id: generated._id },
          {
            $set: {
              pollDeleted: true,
              pollQuestion: post.poll?.question || "",
            },
          }
        );
      }
      await postCollec.deleteOne({ _id: post._id });
      await pollVoteCollec.deleteMany({ pollId: post._id });
      deletedCount += 1;
    }

    // Also ensure any previously updated announcement posts are removed from the feed.
    const updatedAnnouncements = await calendarCollec
      .find({
        isUpdated: true,
        announcementPostId: { $ne: null },
        announcementPostDeleted: { $ne: true },
      })
      .limit(50)
      .toArray();
    if (updatedAnnouncements.length > 0) {
      const annIds = updatedAnnouncements.map((ev) => ev.announcementPostId).filter(Boolean);
      if (annIds.length > 0) {
        await postCollec.deleteMany({ _id: { $in: annIds } });
      }
      for (const ev of updatedAnnouncements) {
        await calendarCollec.updateOne(
          { _id: ev._id },
          { $set: { announcementPostDeleted: true } }
        );
      }
    }

    return { deletedCount };
  })().finally(() => {
    cleanupInFlightByCollec.delete(postCollec);
  });

  cleanupInFlightByCollec.set(postCollec, runCleanup);
  return runCleanup;
}

function startExpiredPollCleanupScheduler({
  getPostCollec,
  getPollVoteCollec,
  getCalendarEventCollec,
  intervalMs = 60_000,
}) {
  const runSweep = () =>
    cleanupExpiredDeadlinePolls({
      getPostCollec,
      getPollVoteCollec,
      getCalendarEventCollec,
    }).catch((err) => {
      console.error("[Polls] Expired poll cleanup error:", err.message);
    });

  setImmediate(runSweep);
  const timer = setInterval(runSweep, intervalMs);
  if (typeof timer.unref === "function") timer.unref();
  return timer;
}

function formatDatePart(date, timeZone) {
  const opts = { month: "short", day: "numeric", year: "numeric" };
  if (timeZone) opts.timeZone = timeZone;
  try {
    return new Intl.DateTimeFormat("en-US", opts).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
  }
}

function formatTimePart(date, timeZone) {
  const opts = { hour: "numeric", minute: "2-digit", hour12: true };
  if (timeZone) opts.timeZone = timeZone;
  try {
    return new Intl.DateTimeFormat("en-US", opts).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true }).format(date);
  }
}

function getDateKeyInZone(date, timeZone) {
  const opts = { year: "numeric", month: "2-digit", day: "2-digit" };
  if (timeZone) opts.timeZone = timeZone;
  try {
    return new Intl.DateTimeFormat("en-CA", opts).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  }
}

function buildEventChangeSummary(oldEvent, nextFields, timeZone) {
  const changes = [];
  const oldTitle = String(oldEvent.title || "").trim();
  const nextTitle = String(nextFields.title || "").trim();
  if (oldTitle !== nextTitle) {
    changes.push(`title changed to ${nextTitle}`);
  }

  const oldStart = parseValidDate(oldEvent.eventStart);
  const nextStart = parseValidDate(nextFields.eventStart);
  if (oldStart && nextStart && oldStart.getTime() !== nextStart.getTime()) {
    const oldDay = getDateKeyInZone(oldStart, timeZone);
    const nextDay = getDateKeyInZone(nextStart, timeZone);
    const oldTime = formatTimePart(oldStart, timeZone);
    const nextTime = formatTimePart(nextStart, timeZone);

    if (oldDay !== nextDay) {
      changes.push(
        `date changed from ${formatDatePart(oldStart, timeZone)} to ${formatDatePart(nextStart, timeZone)}`
      );
    }
    if (oldTime !== nextTime) {
      changes.push(`time changed from ${oldTime} to ${nextTime}`);
    }
  }

  const oldLocation = String(oldEvent.location || "").trim();
  const nextLocation = String(nextFields.location || "").trim();
  if (oldLocation !== nextLocation) {
    changes.push(`location changed to ${nextLocation}`);
  }

  const oldDesc = String(oldEvent.description || "").trim();
  const nextDesc = String(nextFields.description || "").trim();
  if (oldDesc !== nextDesc) {
    changes.push("description updated");
  }

  if (changes.length === 0) return { changedFields: [], message: null };
  const label = nextTitle || oldTitle || "Event";
  return {
    changedFields: changes,
    message: `${label} was updated: ${changes.join(", ")}.`,
  };
}

/**
 * Update a shared calendar event (poll creator / event owner only) without mutating
 * any poll options, votes, or deadlines, and bulk-notify all other users when fields change.
 */
async function updateCalendarEventByOwner({
  eventId,
  userId,
  payload = {},
  getCalendarEventCollec,
  getPostCollec,
  getUserCollec,
  getNotifCollec,
  now = new Date(),
}) {
  if (!ObjectId.isValid(eventId)) {
    return { status: 400, error: "Invalid event ID." };
  }

  const calendarCollec = getCalendarEventCollec();
  const eventObjId = new ObjectId(eventId);
  const existing = await calendarCollec.findOne({ _id: eventObjId });
  if (!existing) {
    return { status: 404, error: "Event not found." };
  }

  let creatorId = existing.pollCreatorId || existing.createdBy;
  if (existing.pollPostId && typeof getPostCollec === "function") {
    const sourcePoll = await getPostCollec().findOne(
      { _id: existing.pollPostId },
      { projection: { authorId: 1 } }
    );
    if (sourcePoll?.authorId) {
      creatorId = sourcePoll.authorId;
    }
  }

  if (!creatorId || String(creatorId) !== String(userId)) {
    return { status: 403, error: "Only the poll creator can edit this event." };
  }

  const nextTitle =
    typeof payload.title === "string" ? payload.title.trim().slice(0, 140) : "";
  if (!nextTitle) {
    return { status: 400, error: "Event title is required." };
  }

  let nextStart = null;
  if (payload.eventStart) {
    nextStart = parseValidDate(payload.eventStart);
  } else if (payload.date && payload.startTime) {
    nextStart = parseValidDate(`${payload.date}T${payload.startTime}`);
  }
  if (!nextStart) {
    return { status: 400, error: "Please select a valid event date and start time." };
  }
  if (nextStart.getTime() <= now.getTime()) {
    return { status: 400, error: "Event date and start time cannot be in the past." };
  }

  const nextLocation =
    typeof payload.location === "string" ? payload.location.trim().slice(0, 200) : "";
  if (!nextLocation) {
    return { status: 400, error: "Event location is required." };
  }

  const nextDescription =
    typeof payload.description === "string"
      ? payload.description.trim().slice(0, 1000)
      : "";
  const timeZone =
    typeof payload.timeZone === "string" && payload.timeZone.trim()
      ? payload.timeZone.trim()
      : undefined;

  const { changedFields, message } = buildEventChangeSummary(
    existing,
    {
      title: nextTitle,
      eventStart: nextStart,
      location: nextLocation,
      description: nextDescription,
    },
    timeZone
  );

  if (changedFields.length === 0) {
    return {
      status: 200,
      changed: false,
      changedFields: [],
      notificationCount: 0,
      event: {
        ...existing,
        eventStart:
          existing.eventStart instanceof Date
            ? existing.eventStart.toISOString()
            : existing.eventStart,
        eventEnd:
          existing.eventEnd instanceof Date
            ? existing.eventEnd.toISOString()
            : existing.eventEnd || null,
      },
    };
  }

  await calendarCollec.updateOne(
    { _id: eventObjId },
    {
      $set: {
        title: nextTitle,
        eventStart: nextStart,
        location: nextLocation,
        description: nextDescription,
        isUpdated: true,
        updatedAt: now,
        ...(existing.announcementPostId ? { announcementPostDeleted: true } : {}),
      },
    }
  );

  if (existing.announcementPostId && typeof getPostCollec === "function") {
    await getPostCollec().deleteOne({ _id: existing.announcementPostId });
  }

  const updated = await calendarCollec.findOne({ _id: eventObjId });
  const ownerObjId = ObjectId.isValid(userId) ? new ObjectId(userId) : userId;

  const notificationCount = message
    ? await sendBulkEventNotifications({
        eventId: eventObjId,
        eventTitle: nextTitle,
        senderId: ownerObjId,
        senderName: existing.createdByName || "Campus Organizer",
        type: "event_updated",
        message,
        extraFields: { editRevision: now.toISOString() },
        getUserCollec,
        getNotifCollec,
        now,
      })
    : 0;

  return {
    status: 200,
    changed: true,
    changedFields,
    notificationCount,
    event: {
      ...updated,
      eventStart:
        updated.eventStart instanceof Date
          ? updated.eventStart.toISOString()
          : updated.eventStart,
      eventEnd:
        updated.eventEnd instanceof Date
          ? updated.eventEnd.toISOString()
          : updated.eventEnd || null,
      updatedAt:
        updated.updatedAt instanceof Date
          ? updated.updatedAt.toISOString()
          : updated.updatedAt || null,
    },
  };
}

async function sendBulkEventNotifications({
  eventId,
  eventTitle,
  senderId,
  senderName,
  type,
  message,
  extraFields = {},
  getUserCollec,
  getNotifCollec,
  now = new Date(),
}) {
  if (!message || typeof getUserCollec !== "function" || typeof getNotifCollec !== "function") {
    return 0;
  }

  const senderObjId = ObjectId.isValid(senderId) ? new ObjectId(senderId) : senderId;
  const eventObjId = ObjectId.isValid(eventId) ? new ObjectId(eventId) : eventId;

  const [users, ownerDoc] = await Promise.all([
    getUserCollec().find({ _id: { $ne: senderObjId } }, { projection: { _id: 1 } }).toArray(),
    getUserCollec().findOne({ _id: senderObjId }, { projection: { fullname: 1 } }),
  ]);

  const resolvedSenderName = ownerDoc?.fullname || senderName || "Campus Organizer";
  const seenRecipients = new Set();
  const notifDocs = [];

  for (const u of users) {
    if (!u?._id) continue;
    const key = String(u._id);
    if (key === String(senderId) || seenRecipients.has(key)) continue;
    seenRecipients.add(key);
    notifDocs.push({
      recipientId: u._id,
      senderId: senderObjId,
      senderName: resolvedSenderName,
      senderPhoto: "",
      type,
      status: "unread",
      eventId: eventObjId,
      eventTitle,
      message,
      eventLink: `/calendar?eventId=${String(eventObjId)}`,
      ...extraFields,
      createdAt: now,
    });
  }

  if (notifDocs.length === 0) return 0;
  const insertRes = await getNotifCollec().insertMany(notifDocs, { ordered: false });
  return insertRes?.insertedCount ?? notifDocs.length;
}

async function notifyAllUsersOfNewEvent({
  event,
  creatorId,
  creatorName,
  timeZone,
  getUserCollec,
  getNotifCollec,
  now = new Date(),
}) {
  if (!event?._id) return 0;
  const startDate = parseValidDate(event.eventStart);
  const whenPart = startDate
    ? ` on ${formatDatePart(startDate, timeZone)} at ${formatTimePart(startDate, timeZone)}`
    : "";
  const locationPart = event.location ? ` (${event.location})` : "";
  const message = `New event added: ${event.title}${whenPart}${locationPart}.`;

  return sendBulkEventNotifications({
    eventId: event._id,
    eventTitle: event.title,
    senderId: creatorId,
    senderName: creatorName || event.createdByName || "Campus Organizer",
    type: "event_created",
    message,
    getUserCollec,
    getNotifCollec,
    now,
  });
}

module.exports = {
  DEADLINE_PRESET_MS,
  parseValidDate,
  parseAndValidatePoll,
  parseAndValidateEventDetails,
  isPollClosed,
  pickWinningOption,
  ensureWinningCalendarEventForPoll,
  serializePollPost,
  castPollVote,
  closePollManually,
  cleanupExpiredDeadlinePolls,
  startExpiredPollCleanupScheduler,
  buildEventChangeSummary,
  updateCalendarEventByOwner,
  notifyAllUsersOfNewEvent,
};
