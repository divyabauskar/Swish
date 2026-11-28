import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { io } from "socket.io-client";
import "./CampusConnect.css";
import { getErrorMessage } from "../utils/getErrorMessage";

let socket;

function CampusConnect() {
  const nav = useNavigate();
  const [chat, setChat] = useState([]);
  const [message, setMessage] = useState("");
  const [imagePreview, setImagePreview] = useState(null);
  const [myId, setMyId] = useState(null);
  const [toast, setToast] = useState("");
  const endRef = useRef(null);
  const fileInputRef = useRef(null);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  };

  useEffect(() => {
    axios
      .get("http://localhost:3000/profile", { withCredentials: true })
      .then((res) => setMyId(res.data._id))
      .catch((err) => showToast(getErrorMessage(err)));

    axios
      .get("http://localhost:3000/campus-chat/history", { withCredentials: true })
      .then((res) => setChat(res.data))
      .catch((err) => showToast(getErrorMessage(err)));

    socket = io("http://localhost:3000", { withCredentials: true });

    socket.on("campus_message", (msg) => {
      setChat((prev) => prev.some((item) => item._id === msg._id) ? prev : [...prev, msg]);
    });
    socket.on("campus_message_updated", ({ messageId, text, editedAt }) => {
      setChat((prev) => prev.map((item) => item._id === messageId ? { ...item, text, editedAt } : item));
    });
    socket.on("campus_message_removed", ({ messageId }) => {
      setChat((prev) => prev.map((item) => item._id === messageId ? { ...item, text: "", image: null, unsent: true } : item));
    });
    socket.on("campus_message_reactions", ({ messageId, reactions }) => {
      setChat((prev) => prev.map((item) => item._id === messageId ? { ...item, reactions } : item));
    });

    socket.on("chat_error", (errMsg) => showToast(errMsg));
    socket.on("connect_error", () => showToast("Could not connect to chat"));

    return () => {
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat]);

  const handleImageSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Base64 overhead: 1MB file becomes ~1.33MB
    if (file.size > 1.5 * 1024 * 1024) {
      showToast("Please choose an image smaller than 1.5MB");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      setImagePreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const removeImagePreview = () => {
    setImagePreview(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const sendMessage = () => {
    const text = message.trim();
    if (!text && !imagePreview) return;
    if (!socket || !socket.connected) {
      showToast("Chat socket is disconnected");
      return;
    }

    // Capture values before state reset
    const payload = {
      text,
      image: imagePreview,
    };

    socket.emit("campus_message", payload);

    // Reset input fields
    setMessage("");
    setImagePreview(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const editMessage = (msg) => {
    const updatedText = window.prompt("Edit your message", msg.text || "");
    if (updatedText === null || !updatedText.trim()) return;
    socket.emit("campus_message_edit", { messageId: msg._id, text: updatedText });
  };

  return (
    <div className="campus-connect-container">
      <div className="campus-connect-header">
        <button className="back-btn" onClick={() => nav("/home")}>
          ‹ Back
        </button>
        <h2>Campus Connect</h2>
        <span className="campus-connect-subtitle">The campus-wide chat lounge</span>
      </div>

      {toast && <div className="campus-toast">{toast}</div>}

      <div className="campus-messages">
        {chat.map((msg, idx) => {
          const isMine =
            msg.senderId === myId || msg.senderId?.toString?.() === myId;
          const imageSrc = msg.image || msg.imageUrl;

          return (
            <div key={msg._id || idx} className={`campus-row ${isMine ? "mine" : "theirs"}`}>
              {!isMine && (
                <div className="campus-sender-name">{msg.senderName}</div>
              )}
              <div className="campus-message-content">
              <div className="campus-bubble">
                {msg.unsent ? <p className="campus-unsent">Message unsent</p> : imageSrc && (
                  <img
                    src={imageSrc}
                    alt="Chat attachment"
                    className="campus-bubble-image"
                  />
                )}
                {!msg.unsent && msg.text && <p className="campus-bubble-text">{msg.text}{msg.editedAt && <small> (edited)</small>}</p>}
              </div>
              {!msg.unsent && <div className="campus-message-actions">
                <details className="campus-message-menu">
                  <summary aria-label="Message options">⋮</summary>
                  <div className="campus-menu-items">
                    {isMine && msg.text && <button onClick={() => editMessage(msg)}>Edit</button>}
                    {isMine && <button onClick={() => socket.emit("campus_message_unsend", { messageId: msg._id })}>Unsend</button>}
                    <div className="campus-reaction-options">{["👍", "❤️", "😂", "😮", "😢", "🎉"].map((emoji) => <button key={emoji} aria-label={`React ${emoji}`} onClick={() => socket.emit("campus_message_react", { messageId: msg._id, emoji })}>{emoji}</button>)}</div>
                  </div>
                </details>
              </div>}
              </div>
              {Object.entries(msg.reactions || {}).length > 0 && <div className="campus-reactions">{Object.entries(msg.reactions).map(([emoji, users]) => <span key={emoji}>{emoji} {users.length}</span>)}</div>}
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {imagePreview && (
        <div className="campus-image-preview-bar">
          <div className="campus-image-preview-item">
            <img src={imagePreview} alt="Selected preview" />
            <button type="button" onClick={removeImagePreview}>
              ×
            </button>
          </div>
        </div>
      )}

      <div className="campus-input-row">
        <button
          type="button"
          className="campus-plus-btn"
          onClick={() => fileInputRef.current?.click()}
          aria-label="Add photo"
        >
          +
        </button>
        <input
          type="file"
          accept="image/*"
          ref={fileInputRef}
          onChange={handleImageSelect}
          hidden
        />

        <input
          type="text"
          placeholder="Say something to the campus..."
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") sendMessage();
          }}
        />
        <button className="campus-send-btn" onClick={sendMessage}>
          Send
        </button>
      </div>
    </div>
  );
}

export default CampusConnect;
