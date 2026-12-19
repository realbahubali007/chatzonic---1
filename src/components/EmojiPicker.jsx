import { useState, useEffect, useRef } from 'react';

const SETS = {
  '😀': '😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😋 😛 😜 🤪 😎 🤩 🥳 😏 😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🫡 🤭 🤫 😶 😐 😑 😬 🙄 😯 😦 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕'.split(' '),
  '👍': '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐 🖖 👋 🤝 🙏 💪 👏 🙌 👐 🤲 ✍️ 💅 🫶 🫰 🤌 🫵 👀 👁 🧠 🫀 🦴 👣'.split(' '),
  '❤️': '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ✨ 🌟 ⭐ 🔥 💥 💫 🎉 🎊 🎈 🎁 🏆 🥇 💯 ✅ ❌ ⚡ 🌈 ☀️ 🌙 ☁️ ❄️ 💧 🌊'.split(' '),
  '🐶': '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🦆 🦉 🦄 🐝 🦋 🐢 🐍 🐙 🐬 🐳 🌸 🌹 🌻 🌲 🍀 🍁'.split(' '),
  '🍕': '🍏 🍎 🍌 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🥑 🍅 🌽 🥕 🍞 🧀 🍳 🥞 🍔 🍟 🍕 🌭 🌮 🌯 🍣 🍜 🍝 🍩 🍪 🎂 🍰 🍫 🍿 ☕ 🍵 🥤 🍺 🍷 🥂'.split(' '),
  '⚽': '⚽ 🏀 🏈 ⚾ 🎾 🏐 🏉 🎱 🏓 🏸 🥊 🎮 🎯 🎲 🎧 🎤 🎸 🎹 🎬 📷 📚 💻 📱 🚗 ✈️ 🚀 🏠 🌍 💡 🔑 🔒 💎 💰 📌 📎 ✏️'.split(' '),
};

export default function EmojiPicker({ onPick, onClose }) {
  const [tab, setTab] = useState('😀');
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest('[data-emoji-btn]')) onClose(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onClose]);
  return (
    <div className="emoji glass" ref={ref}>
      <div className="emoji-tabs">{Object.keys(SETS).map((k) => <button key={k} className={k === tab ? 'active' : ''} onClick={() => setTab(k)}>{k}</button>)}</div>
      <div className="emoji-grid">{SETS[tab].map((e) => <button key={e} onClick={() => onPick(e)}>{e}</button>)}</div>
    </div>
  );
}
