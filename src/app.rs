use std::io::stdout;
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::time::{Duration, Instant};

use crate::config::Config;
use crate::store;
use crate::stream;

use ratatui::crossterm::event::{
    DisableMouseCapture, EnableMouseCapture, Event, KeyCode, KeyEvent, KeyEventKind, KeyModifiers,
    KeyboardEnhancementFlags, MouseButton, MouseEvent, MouseEventKind, PopKeyboardEnhancementFlags,
    PushKeyboardEnhancementFlags,
};
use ratatui::crossterm::{event, execute};
use ratatui::layout::{Constraint, Layout, Position, Rect};
use ratatui::style::{Color, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Paragraph, Wrap};
use ratatui::{DefaultTerminal, Frame};

const TICK_RATE: Duration = Duration::from_millis(500);
/// Text rows inside the prompt.
const BOX_LINES: u16 = 6;
/// Outer height of the prompt, including the border.
const BOX_HEIGHT: u16 = BOX_LINES + 2;

const VOID: Color = Color::Rgb(4, 8, 18);
const INK: Color = Color::Rgb(186, 230, 253);
const CYAN: Color = Color::Rgb(34, 211, 238);
const CYAN_DIM: Color = Color::Rgb(14, 78, 110);
const MAGENTA: Color = Color::Rgb(192, 132, 252);
const HUD: Color = Color::Rgb(125, 166, 196);

pub fn main() -> std::io::Result<()> {
    let mut terminal = ratatui::init();
    let _ = execute!(
        stdout(),
        EnableMouseCapture,
        PushKeyboardEnhancementFlags(KeyboardEnhancementFlags::DISAMBIGUATE_ESCAPE_CODES),
    );

    let app_result = App::open().run(&mut terminal);

    let _ = execute!(stdout(), PopKeyboardEnhancementFlags, DisableMouseCapture);
    ratatui::restore();
    app_result
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Focus {
    Conversations,
    Chat,
    Prompt,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Role {
    You,
    Ai,
}

struct Message {
    role: Role,
    /// Text placed in the next API request.
    content: String,
    speaker: String,
    sent_at: String,
}

struct Conversation {
    id: u32,
    title: String,
    messages: Vec<Message>,
    input: String,
    cursor: usize,
    chat_scroll: u16,
    stick: bool,
}

impl Conversation {
    fn new(id: u32) -> Self {
        Self {
            id,
            title: "New chat".to_string(),
            messages: Vec::new(),
            input: String::new(),
            cursor: 0,
            chat_scroll: 0,
            stick: false,
        }
    }
}

struct Hits {
    conversations: Rect,
    conversation_rows: Vec<(u32, Rect)>,
    chat: Rect,
    prompt: Rect,
    model_rows: Vec<(usize, Rect)>,
}

impl Default for Hits {
    fn default() -> Self {
        Self {
            conversations: Rect::default(),
            conversation_rows: Vec::new(),
            chat: Rect::default(),
            prompt: Rect::default(),
            model_rows: Vec::new(),
        }
    }
}

struct ChatStream {
    rx: Receiver<stream::StreamMsg>,
    conversation: usize,
    message: usize,
}

struct App {
    running: bool,
    focus: Focus,
    conversations: Vec<Conversation>,
    active: usize,
    next_conversation: u32,
    conv_scroll: u16,
    cursor_on: bool,
    /// When false, Enter stores the prompt and does not call the server.
    live: bool,
    config: Config,
    models: Vec<stream::RemoteModel>,
    model_index: usize,
    models_open: bool,
    model_scroll: u16,
    model_error: Option<String>,
    models_rx: Option<Receiver<Result<Vec<stream::RemoteModel>, String>>>,
    chat: Option<ChatStream>,
    hits: Hits,
    /// `None` in tests so they never read or write `~/.chatao`.
    store_path: Option<PathBuf>,
}

impl App {
    fn new() -> Self {
        Self {
            running: true,
            focus: Focus::Prompt,
            conversations: vec![Conversation::new(1)],
            active: 0,
            next_conversation: 2,
            conv_scroll: 0,
            cursor_on: true,
            live: true,
            config: Config::load(),
            models: Vec::new(),
            model_index: 0,
            models_open: false,
            model_scroll: 0,
            model_error: None,
            models_rx: None,
            chat: None,
            hits: Hits::default(),
            store_path: None,
        }
    }

    fn open() -> Self {
        let mut app = Self::new();
        app.store_path = store::default_path();
        app.restore();
        app
    }

    fn run(&mut self, terminal: &mut DefaultTerminal) -> std::io::Result<()> {
        self.refresh_models();
        let mut last_tick = Instant::now();
        while self.running {
            self.drain();
            terminal.draw(|frame| self.render(frame))?;
            let timeout = if self.chat.is_some() {
                Duration::from_millis(30)
            } else {
                TICK_RATE.saturating_sub(last_tick.elapsed())
            };
            if event::poll(timeout)? {
                match event::read()? {
                    Event::Key(key) => self.handle_key(key),
                    Event::Mouse(mouse) => self.handle_mouse(mouse),
                    _ => {}
                }
            }
            if last_tick.elapsed() >= TICK_RATE {
                self.on_tick();
                last_tick = Instant::now();
            }
        }
        self.save_store();
        Ok(())
    }

    fn render(&mut self, frame: &mut Frame) {
        self.hits = Hits::default();
        frame.render_widget(Block::default().style(hud()), frame.area());

        let shell = Block::bordered()
            .border_style(Style::new().fg(CYAN))
            .style(hud())
            .title(Span::styled(" CHATAO ", Style::new().fg(CYAN).bold()))
            .title(self.status_line())
            .title_bottom(self.help_line());
        let body = shell.inner(frame.area());
        frame.render_widget(shell, frame.area());
        if body.width == 0 || body.height == 0 {
            return;
        }

        let sidebar = sidebar_width(body.width);
        let [conversations, main] =
            Layout::horizontal([Constraint::Length(sidebar), Constraint::Fill(1)]).areas(body);
        let [chat, prompt] =
            Layout::vertical([Constraint::Fill(1), Constraint::Length(BOX_HEIGHT)]).areas(main);
        self.render_conversations(frame, conversations);
        self.render_chat(frame, chat);
        self.render_prompt(frame, prompt);
        if self.models_open {
            self.render_model_picker(frame, body);
        }
    }

    fn render_model_picker(&mut self, frame: &mut Frame, area: Rect) {
        let rows = self.models.len().max(1) as u16;
        let height = (rows + 2).clamp(4, area.height.max(4));
        let width = area.width.min(52).max(24);
        let rect = Rect {
            x: area.x + area.width.saturating_sub(width) / 2,
            y: area.y + area.height.saturating_sub(height) / 2,
            width,
            height,
        };
        let block = panel("Models", true).title(Line::from(" Enter ").right_aligned());
        let inner = block.inner(rect);
        frame.render_widget(Block::default().style(hud()), rect);
        frame.render_widget(block, rect);
        if inner.width == 0 || inner.height == 0 {
            return;
        }
        if self.models.is_empty() {
            let message = self
                .model_error
                .clone()
                .unwrap_or_else(|| "Loading models…".to_string());
            frame.render_widget(
                Paragraph::new(message)
                    .style(Style::new().fg(HUD).bg(VOID))
                    .wrap(Wrap { trim: false }),
                inner,
            );
            return;
        }

        let height = inner.height as usize;
        let mut scroll = self.model_scroll as usize;
        if self.model_index < scroll {
            scroll = self.model_index;
        } else if self.model_index >= scroll + height {
            scroll = self.model_index + 1 - height;
        }
        self.model_scroll = scroll as u16;
        let width = inner.width as usize;
        for row in 0..height {
            let Some(model) = self.models.get(scroll + row) else {
                break;
            };
            let selected = scroll + row == self.model_index;
            let style = if selected {
                Style::new().fg(VOID).bg(CYAN).bold()
            } else {
                hud()
            };
            let marker = if selected { ">" } else { " " };
            let label = if model.name != model.id {
                format!(
                    "{marker} [{}] {}  {}",
                    row + scroll + 1,
                    model.name,
                    model.id
                )
            } else {
                format!("{marker} [{}] {}", row + scroll + 1, model.name)
            };
            let text = fit_end(&label, width);
            let padded = format!("{text:<width$}");
            let row_rect = Rect {
                x: inner.x,
                y: inner.y + row as u16,
                width: inner.width,
                height: 1,
            };
            frame.render_widget(Paragraph::new(Span::styled(padded, style)), row_rect);
            self.hits.model_rows.push((scroll + row, row_rect));
        }
    }

    fn status_line(&self) -> Line<'static> {
        let model = self.model_label();
        let (mark, color) = if self.model_error.is_some() {
            ("● OFFLINE ", MAGENTA)
        } else if self.models.is_empty() {
            ("● … ", HUD)
        } else {
            ("● LIVE ", CYAN)
        };
        Line::from(vec![
            Span::styled(format!(" [Model: {model}] "), Style::new().fg(HUD)),
            Span::styled(mark, Style::new().fg(color).bold()),
        ])
        .right_aligned()
    }

    fn help_line(&self) -> Line<'static> {
        let streaming = if self.chat.is_some() {
            " │ Streaming"
        } else {
            ""
        };
        Line::from(Span::styled(
            format!(
                " Tab: Focus │ Ctrl+G: Model │ Ctrl+N: New │ ↑↓: Select │ Shift+Enter: New line │ Enter: Send │ Ctrl+C: Quit{streaming} "
            ),
            Style::new().fg(HUD),
        ))
        .centered()
    }

    fn render_conversations(&mut self, frame: &mut Frame, area: Rect) {
        let focused = self.focus == Focus::Conversations;
        let block = panel("Conversations", focused).title(Line::from(" Ctrl+N ").right_aligned());
        let inner = block.inner(area);
        frame.render_widget(block, area);
        self.hits.conversations = area;
        if inner.width == 0 || inner.height == 0 {
            return;
        }

        let height = inner.height as usize;
        let mut scroll = self.conv_scroll as usize;
        if self.active < scroll {
            scroll = self.active;
        } else if self.active >= scroll + height {
            scroll = self.active + 1 - height;
        }
        self.conv_scroll = scroll as u16;

        let width = inner.width as usize;
        for row in 0..height {
            let Some(conversation) = self.conversations.get(scroll + row) else {
                break;
            };
            let selected = scroll + row == self.active;
            let style = if selected {
                Style::new().fg(VOID).bg(CYAN).bold()
            } else {
                hud()
            };
            let marker = if selected { ">" } else { " " };
            let text = fit_end(
                &format!("{marker} [{}] {}", conversation.id, conversation.title),
                width,
            );
            let padded = format!("{text:<width$}");
            let rect = Rect {
                x: inner.x,
                y: inner.y + row as u16,
                width: inner.width,
                height: 1,
            };
            frame.render_widget(Paragraph::new(Span::styled(padded, style)), rect);
            self.hits.conversation_rows.push((conversation.id, rect));
        }
    }

    fn render_chat(&mut self, frame: &mut Frame, area: Rect) {
        let block = panel("Chat History", self.focus == Focus::Chat);
        let inner = block.inner(area);
        frame.render_widget(block, area);
        self.hits.chat = area;
        if inner.width == 0 || inner.height == 0 {
            return;
        }
        if self.active().messages.is_empty() {
            frame.render_widget(
                Paragraph::new("Enter sends to the selected model. Ctrl+G lists models.")
                    .style(Style::new().fg(HUD).bg(VOID))
                    .wrap(Wrap { trim: false }),
                inner,
            );
            return;
        }

        let lines = self.chat_lines(inner.width as usize);
        let total = lines.len() as u16;
        let max_scroll = total.saturating_sub(inner.height);
        let conversation = self.active_mut();
        if conversation.stick || conversation.chat_scroll >= max_scroll {
            conversation.chat_scroll = max_scroll;
            conversation.stick = true;
        }
        let shown: Vec<_> = lines
            .into_iter()
            .skip(conversation.chat_scroll as usize)
            .take(inner.height as usize)
            .collect();
        frame.render_widget(Paragraph::new(shown).style(hud()), inner);
    }

    fn chat_lines(&self, width: usize) -> Vec<Line<'static>> {
        let mut lines = Vec::new();
        for (index, message) in self.active().messages.iter().enumerate() {
            lines.extend(wrap_message(message, width));
            if index + 1 != self.active().messages.len() {
                lines.push(Line::from(""));
            }
        }
        lines
    }

    fn render_prompt(&mut self, frame: &mut Frame, area: Rect) {
        let block = panel("Prompt Input", self.focus == Focus::Prompt)
            .title(Line::from(" Shift+Enter ").right_aligned());
        let inner = block.inner(area);
        frame.render_widget(block, area);
        self.hits.prompt = area;
        if inner.width == 0 || inner.height == 0 {
            return;
        }
        let (lines, cursor_row, cursor_col) = self.prompt_text();
        let scroll_y = cursor_row.saturating_sub(inner.height.saturating_sub(1));
        let scroll_x = cursor_col.saturating_sub(inner.width.saturating_sub(1));
        frame.render_widget(
            Paragraph::new(lines)
                .style(hud())
                .scroll((scroll_y, scroll_x)),
            inner,
        );
    }

    fn prompt_text(&self) -> (Vec<Line<'static>>, u16, u16) {
        let input = self.active().input.clone();
        let cursor = self.active().cursor.min(input.chars().count());
        let (row, col) = cursor_position(&input, cursor);
        let show_cursor = self.focus == Focus::Prompt && self.cursor_on;
        let mut lines = Vec::new();
        for (index, line) in input.split('\n').enumerate() {
            let prefix = if index == 0 { ">> " } else { "" };
            if show_cursor && index == row {
                lines.push(prompt_cursor_line(line, col, prefix));
            } else {
                lines.push(Line::from(format!("{prefix}{line}")));
            }
        }
        let prefix_cols = if row == 0 { 3 } else { 0 };
        (lines, row as u16, (prefix_cols + col) as u16)
    }

    fn handle_key(&mut self, key: KeyEvent) {
        if !matches!(key.kind, KeyEventKind::Press | KeyEventKind::Repeat) {
            return;
        }
        let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
        match key.code {
            KeyCode::Char('c') if ctrl => self.running = false,
            KeyCode::Char('n') if ctrl => self.new_conversation(),
            KeyCode::Char('m' | 'g') if ctrl => self.open_models(),
            KeyCode::Char('j') if ctrl && self.focus == Focus::Prompt => self.insert_char('\n'),
            KeyCode::Enter if self.models_open => self.models_open = false,
            KeyCode::Enter
                if self.focus == Focus::Prompt
                    && (key.modifiers.contains(KeyModifiers::SHIFT)
                        || key.modifiers.contains(KeyModifiers::ALT)) =>
            {
                self.insert_char('\n');
            }
            KeyCode::Enter if self.focus == Focus::Prompt => self.submit(),
            KeyCode::Tab => self.cycle_focus(true),
            KeyCode::BackTab => self.cycle_focus(false),
            KeyCode::Esc => {
                if self.models_open {
                    self.models_open = false;
                } else {
                    self.focus = Focus::Conversations;
                }
            }
            code => {
                if self.models_open {
                    self.model_key(code);
                } else {
                    match self.focus {
                        Focus::Prompt => self.edit_prompt(code),
                        Focus::Conversations => self.conversation_key(code),
                        Focus::Chat => self.chat_key(code),
                    }
                }
            }
        }
    }

    fn handle_mouse(&mut self, mouse: MouseEvent) {
        let pos = Position::new(mouse.column, mouse.row);
        match mouse.kind {
            MouseEventKind::Down(MouseButton::Left) => {
                if let Some(&(index, _)) = self
                    .hits
                    .model_rows
                    .iter()
                    .find(|(_, rect)| rect.contains(pos))
                {
                    self.model_index = index;
                    self.models_open = false;
                    return;
                }
                if let Some(&(id, _)) = self
                    .hits
                    .conversation_rows
                    .iter()
                    .find(|(_, rect)| rect.contains(pos))
                {
                    if let Some(index) = self
                        .conversations
                        .iter()
                        .position(|conversation| conversation.id == id)
                    {
                        self.active = index;
                    }
                    self.focus = Focus::Conversations;
                    return;
                }
                if self.hits.prompt.contains(pos) {
                    self.focus = Focus::Prompt;
                } else if self.hits.chat.contains(pos) {
                    self.focus = Focus::Chat;
                } else if self.hits.conversations.contains(pos) {
                    self.focus = Focus::Conversations;
                }
            }
            MouseEventKind::ScrollUp if self.hits.chat.contains(pos) => self.scroll_chat(-3),
            MouseEventKind::ScrollDown if self.hits.chat.contains(pos) => self.scroll_chat(3),
            _ => {}
        }
    }

    fn cycle_focus(&mut self, forward: bool) {
        let order = [Focus::Conversations, Focus::Chat, Focus::Prompt];
        let current = order
            .iter()
            .position(|focus| *focus == self.focus)
            .unwrap_or(0);
        let len = order.len();
        let next = if forward {
            (current + 1) % len
        } else {
            (current + len - 1) % len
        };
        self.focus = order[next];
    }

    fn model_key(&mut self, code: KeyCode) {
        match code {
            KeyCode::Up => self.move_model(false),
            KeyCode::Down => self.move_model(true),
            KeyCode::PageUp => {
                for _ in 0..5 {
                    self.move_model(false);
                }
            }
            KeyCode::PageDown => {
                for _ in 0..5 {
                    self.move_model(true);
                }
            }
            KeyCode::Char(ch @ '1'..='9') => {
                let index = usize::from(ch as u8 - b'1');
                if index < self.models.len() {
                    self.model_index = index;
                    self.models_open = false;
                }
            }
            _ => {}
        }
    }

    fn move_model(&mut self, next: bool) {
        if self.models.is_empty() {
            return;
        }
        if next {
            self.model_index = (self.model_index + 1).min(self.models.len() - 1);
        } else {
            self.model_index = self.model_index.saturating_sub(1);
        }
    }

    fn conversation_key(&mut self, code: KeyCode) {
        match code {
            KeyCode::Up => self.move_conversation(false),
            KeyCode::Down => self.move_conversation(true),
            KeyCode::PageUp => {
                for _ in 0..5 {
                    self.move_conversation(false);
                }
            }
            KeyCode::PageDown => {
                for _ in 0..5 {
                    self.move_conversation(true);
                }
            }
            KeyCode::Enter => self.focus = Focus::Prompt,
            _ => {}
        }
    }

    fn chat_key(&mut self, code: KeyCode) {
        match code {
            KeyCode::Up | KeyCode::PageUp => self.scroll_chat(-5),
            KeyCode::Down | KeyCode::PageDown => self.scroll_chat(5),
            _ => {}
        }
    }

    fn scroll_chat(&mut self, delta: i16) {
        let conversation = self.active_mut();
        let next = conversation.chat_scroll as i32 + delta as i32;
        conversation.chat_scroll = next.max(0) as u16;
        conversation.stick = false;
    }

    fn edit_prompt(&mut self, code: KeyCode) {
        match code {
            KeyCode::Backspace => {
                let conversation = self.active_mut();
                if conversation.cursor == 0 {
                    return;
                }
                let mut chars: Vec<char> = conversation.input.chars().collect();
                conversation.cursor -= 1;
                chars.remove(conversation.cursor);
                conversation.input = chars.into_iter().collect();
            }
            KeyCode::Delete => {
                let conversation = self.active_mut();
                let mut chars: Vec<char> = conversation.input.chars().collect();
                if conversation.cursor < chars.len() {
                    chars.remove(conversation.cursor);
                    conversation.input = chars.into_iter().collect();
                }
            }
            KeyCode::Left => {
                let conversation = self.active_mut();
                conversation.cursor = conversation.cursor.saturating_sub(1);
            }
            KeyCode::Right => {
                let conversation = self.active_mut();
                if conversation.cursor < conversation.input.chars().count() {
                    conversation.cursor += 1;
                }
            }
            KeyCode::Home => self.active_mut().cursor = 0,
            KeyCode::End => {
                let conversation = self.active_mut();
                conversation.cursor = conversation.input.chars().count();
            }
            KeyCode::Char(ch) => self.insert_char(ch),
            KeyCode::Up => self.move_prompt_line(false),
            KeyCode::Down => self.move_prompt_line(true),
            _ => {}
        }
    }

    fn insert_char(&mut self, ch: char) {
        let conversation = self.active_mut();
        let mut chars: Vec<char> = conversation.input.chars().collect();
        let at = conversation.cursor.min(chars.len());
        chars.insert(at, ch);
        conversation.cursor = at + 1;
        conversation.input = chars.into_iter().collect();
    }

    fn move_prompt_line(&mut self, down: bool) {
        let conversation = self.active_mut();
        let chars: Vec<char> = conversation.input.chars().collect();
        let cursor = conversation.cursor.min(chars.len());
        let line_start = chars[..cursor]
            .iter()
            .rposition(|ch| *ch == '\n')
            .map(|index| index + 1)
            .unwrap_or(0);
        let column = cursor - line_start;
        if down {
            let Some(break_at) = chars[cursor..].iter().position(|ch| *ch == '\n') else {
                conversation.cursor = chars.len();
                return;
            };
            let next_start = cursor + break_at + 1;
            let next_len = chars[next_start..]
                .iter()
                .position(|ch| *ch == '\n')
                .unwrap_or(chars.len() - next_start);
            conversation.cursor = next_start + column.min(next_len);
        } else if line_start == 0 {
            conversation.cursor = column.min(cursor);
        } else {
            let previous_end = line_start - 1;
            let previous_start = chars[..previous_end]
                .iter()
                .rposition(|ch| *ch == '\n')
                .map(|index| index + 1)
                .unwrap_or(0);
            let previous_len = previous_end - previous_start;
            conversation.cursor = previous_start + column.min(previous_len);
        }
    }

    fn request_history(&self) -> Vec<crate::stream::Turn> {
        self.active()
            .messages
            .iter()
            .filter(|message| !message.content.trim().is_empty())
            .map(|message| crate::stream::Turn {
                role: match message.role {
                    Role::You => "user".to_string(),
                    Role::Ai => "assistant".to_string(),
                },
                content: message.content.clone(),
            })
            .collect()
    }

    fn submit(&mut self) {
        let text = self.active().input.trim().to_string();
        if text.is_empty() || self.chat.is_some() {
            return;
        }
        {
            let conversation = self.active_mut();
            if conversation.title == "New chat" {
                conversation.title = conversation_title(&text);
            }
            conversation.messages.push(Message {
                role: Role::You,
                content: text,
                speaker: "You".to_string(),
                sent_at: timestamp(),
            });
            conversation.input.clear();
            conversation.cursor = 0;
            conversation.stick = true;
        }
        self.save_store();
        if !self.live {
            return;
        }
        let history = self.request_history();
        let conversation = self.active;
        let message = self.active().messages.len();
        let speaker = self.model_name();
        let sent_at = timestamp();
        self.active_mut().messages.push(Message {
            role: Role::Ai,
            content: String::new(),
            speaker,
            sent_at,
        });
        let (tx, rx) = mpsc::channel();
        stream::spawn(
            self.config.clone(),
            self.model_id().to_string(),
            history,
            tx,
        );
        self.chat = Some(ChatStream {
            rx,
            conversation,
            message,
        });
    }

    fn new_conversation(&mut self) {
        let idle = {
            let current = self.active();
            current.messages.is_empty() && current.input.trim().is_empty()
        };
        if idle {
            self.focus = Focus::Prompt;
            return;
        }
        let id = self.next_conversation;
        self.next_conversation = self.next_conversation.saturating_add(1);
        self.conversations.push(Conversation::new(id));
        self.active = self.conversations.len() - 1;
        self.focus = Focus::Prompt;
        self.save_store();
    }

    fn move_conversation(&mut self, next: bool) {
        if self.conversations.is_empty() {
            return;
        }
        if next {
            self.active = (self.active + 1).min(self.conversations.len() - 1);
        } else {
            self.active = self.active.saturating_sub(1);
        }
    }

    fn active(&self) -> &Conversation {
        &self.conversations[self.active]
    }

    fn active_mut(&mut self) -> &mut Conversation {
        &mut self.conversations[self.active]
    }

    fn open_models(&mut self) {
        self.models_open = !self.models_open;
        if self.models_open && self.live {
            self.refresh_models();
        }
    }

    fn refresh_models(&mut self) {
        if self.models_rx.is_some() {
            return;
        }
        let (tx, rx) = mpsc::channel();
        self.models_rx = Some(rx);
        let config = self.config.clone();
        std::thread::spawn(move || {
            let _ = tx.send(stream::list_models(&config));
        });
    }

    fn drain(&mut self) {
        if let Some(rx) = self.models_rx.take() {
            match rx.try_recv() {
                Ok(Ok(models)) => self.apply_models(models),
                Ok(Err(error)) => self.model_error = Some(error),
                Err(TryRecvError::Empty) => self.models_rx = Some(rx),
                Err(TryRecvError::Disconnected) => {
                    if self.models.is_empty() && self.model_error.is_none() {
                        self.model_error = Some("Model list closed before it arrived.".to_string());
                    }
                }
            }
        }
        let Some(chat) = self.chat.take() else {
            return;
        };
        let mut finished = false;
        loop {
            match chat.rx.try_recv() {
                Ok(stream::StreamMsg::Delta(text)) => {
                    self.append_reply(chat.conversation, chat.message, &text);
                }
                Ok(stream::StreamMsg::Error(text)) => {
                    self.append_reply(chat.conversation, chat.message, &text);
                    finished = true;
                }
                Ok(stream::StreamMsg::Done) => finished = true,
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => {
                    finished = true;
                    break;
                }
            }
        }
        if finished {
            self.save_store();
        } else {
            self.chat = Some(chat);
        }
    }

    fn restore(&mut self) {
        let Some(path) = self.store_path.clone() else {
            return;
        };
        let Some(snapshot) = store::load(&path) else {
            return;
        };
        if snapshot.conversations.is_empty() {
            return;
        }
        self.conversations = snapshot
            .conversations
            .into_iter()
            .map(|saved| Conversation {
                id: saved.id,
                title: saved.title,
                messages: saved
                    .messages
                    .into_iter()
                    .map(|message| Message {
                        role: match message.role.as_str() {
                            "assistant" => Role::Ai,
                            _ => Role::You,
                        },
                        content: message.content,
                        speaker: message.speaker,
                        sent_at: message.sent_at,
                    })
                    .collect(),
                input: saved.input,
                cursor: saved.cursor,
                chat_scroll: 0,
                stick: true,
            })
            .collect();
        self.next_conversation = snapshot.next_id.max(1);
        self.active = snapshot.active.min(self.conversations.len() - 1);
    }

    fn save_store(&self) {
        let Some(path) = &self.store_path else {
            return;
        };
        let snapshot = store::Snapshot {
            next_id: self.next_conversation,
            active: self.active,
            conversations: self
                .conversations
                .iter()
                .map(|conversation| store::Conversation {
                    id: conversation.id,
                    title: conversation.title.clone(),
                    input: conversation.input.clone(),
                    cursor: conversation.cursor,
                    messages: conversation
                        .messages
                        .iter()
                        .map(|message| store::Message {
                            role: match message.role {
                                Role::You => "user".to_string(),
                                Role::Ai => "assistant".to_string(),
                            },
                            content: message.content.clone(),
                            speaker: message.speaker.clone(),
                            sent_at: message.sent_at.clone(),
                        })
                        .collect(),
                })
                .collect(),
        };
        let _ = store::save(path, &snapshot);
    }

    fn append_reply(&mut self, conversation: usize, message: usize, text: &str) {
        let Some(conversation) = self.conversations.get_mut(conversation) else {
            return;
        };
        let Some(message) = conversation.messages.get_mut(message) else {
            return;
        };
        if !message.content.is_empty() && message.content.ends_with('\n') && text == "\n" {
            return;
        }
        message.content.push_str(text);
        conversation.stick = true;
    }

    fn apply_models(&mut self, models: Vec<stream::RemoteModel>) {
        if models.is_empty() {
            self.model_error = Some("The server returned no models.".to_string());
            return;
        }
        let current = self.model_id().to_string();
        let preferred = self.config.default_model.clone();
        self.model_index = models
            .iter()
            .position(|model| model.id == current)
            .or_else(|| models.iter().position(|model| model.id == preferred))
            .unwrap_or(0);
        self.models = models;
        self.model_error = None;
    }

    fn model_id(&self) -> &str {
        self.models
            .get(self.model_index)
            .map(|model| model.id.as_str())
            .unwrap_or(self.config.default_model.as_str())
    }

    fn model_name(&self) -> String {
        self.models
            .get(self.model_index)
            .map(|model| model.name.clone())
            .unwrap_or_else(|| "Agent".to_string())
    }

    fn model_label(&self) -> String {
        if let Some(model) = self.models.get(self.model_index) {
            model.name.clone()
        } else if self.model_error.is_some() {
            "—".to_string()
        } else {
            "…".to_string()
        }
    }

    fn on_tick(&mut self) {
        self.cursor_on = !self.cursor_on;
    }
}

/// Width of the conversation column. About a third of the screen, kept
/// readable without crowding the chat.
fn sidebar_width(total: u16) -> u16 {
    let preferred = total.saturating_mul(3) / 10;
    preferred.clamp(22, 40).min(total.saturating_sub(24))
}

fn conversation_title(text: &str) -> String {
    let line = text
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("New chat")
        .trim();
    let chars: Vec<char> = line.chars().collect();
    if chars.len() <= 28 {
        line.to_string()
    } else {
        format!("{}…", chars.iter().take(27).collect::<String>())
    }
}

fn hud() -> Style {
    Style::new().bg(VOID).fg(INK)
}

fn panel(title: &str, focused: bool) -> Block<'static> {
    let border = if focused { CYAN } else { CYAN_DIM };
    let title_color = if focused { CYAN } else { INK };
    Block::bordered()
        .border_style(Style::new().fg(border))
        .style(hud())
        .title(Span::styled(
            format!(" {title} "),
            Style::new().fg(title_color).bold(),
        ))
}

fn wrap_message(message: &Message, width: usize) -> Vec<Line<'static>> {
    let style = match message.role {
        Role::You => Style::new().fg(CYAN).bold(),
        Role::Ai => Style::new().fg(MAGENTA).bold(),
    };
    let mut lines = vec![Line::from(Span::styled(
        format!("[{}] {}", message.speaker, message.sent_at),
        style,
    ))];
    if !message.content.is_empty() {
        lines.extend(wrap_body(&message.content, width));
    }
    lines
}

fn wrap_body(text: &str, width: usize) -> Vec<Line<'static>> {
    if width == 0 {
        return Vec::new();
    }
    let mut lines = Vec::new();
    for paragraph in text.split('\n') {
        let words: Vec<&str> = paragraph.split_whitespace().collect();
        if words.is_empty() {
            lines.push(Line::from(""));
            continue;
        }
        let mut current = String::new();
        for word in words {
            let gap = if current.is_empty() { 0 } else { 1 };
            if !current.is_empty() && current.chars().count() + gap + word.chars().count() > width {
                lines.push(Line::from(current));
                current = word.to_string();
            } else {
                if gap == 1 {
                    current.push(' ');
                }
                current.push_str(word);
            }
        }
        if !current.is_empty() {
            lines.push(Line::from(current));
        }
    }
    lines
}

fn timestamp() -> String {
    std::process::Command::new("date")
        .arg("+%Y-%m-%d %H:%M")
        .output()
        .ok()
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
        .unwrap_or_else(|| "—".to_string())
}

fn fit_end(text: &str, width: usize) -> String {
    let count = text.chars().count();
    if width == 0 || count <= width {
        return text.to_string();
    }
    if width == 1 {
        return "…".to_string();
    }
    let skip = count - (width - 1);
    let tail: String = text.chars().skip(skip).collect();
    format!("…{tail}")
}

fn cursor_position(text: &str, cursor: usize) -> (usize, usize) {
    let mut row = 0;
    let mut column = 0;
    for (index, ch) in text.chars().enumerate() {
        if index == cursor {
            break;
        }
        if ch == '\n' {
            row += 1;
            column = 0;
        } else {
            column += 1;
        }
    }
    (row, column)
}

fn prompt_cursor_line(line: &str, column: usize, prefix: &str) -> Line<'static> {
    let chars: Vec<char> = line.chars().collect();
    let column = column.min(chars.len());
    let before: String = chars[..column].iter().collect();
    let under = chars.get(column).copied();
    let after: String = if column < chars.len() {
        chars[column + 1..].iter().collect()
    } else {
        String::new()
    };
    let mut spans = vec![Span::raw(prefix.to_string()), Span::raw(before)];
    match under {
        Some(ch) => {
            spans.push(Span::styled(ch.to_string(), Style::new().bg(CYAN).fg(VOID)));
            spans.push(Span::raw(after));
        }
        None => spans.push(Span::styled(" ", Style::new().bg(CYAN).fg(VOID))),
    }
    Line::from(spans)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ratatui::Terminal;
    use ratatui::backend::TestBackend;
    use ratatui::buffer::Buffer;

    fn app() -> App {
        let mut app = App::new();
        app.live = false;
        app
    }

    fn draw(app: &mut App, width: u16, height: u16) -> Buffer {
        let backend = TestBackend::new(width, height);
        let mut terminal = Terminal::new(backend).unwrap();
        terminal.draw(|frame| app.render(frame)).unwrap();
        terminal.backend().buffer().clone()
    }

    fn text_of(buffer: &Buffer) -> String {
        let area = buffer.area();
        let mut out = String::new();
        for y in area.y..area.y + area.height {
            for x in area.x..area.x + area.width {
                out.push_str(buffer[(x, y)].symbol());
            }
            out.push('\n');
        }
        out
    }

    #[test]
    fn layout_is_chat_only() {
        let mut app = app();
        let screen = text_of(&draw(&mut app, 100, 30));
        assert!(screen.contains("CHATAO"), "{screen}");
        assert!(screen.contains("Conversations"), "{screen}");
        assert!(screen.contains("Chat History"), "{screen}");
        assert!(screen.contains("Prompt Input"), "{screen}");
        assert!(app.hits.conversations.x < app.hits.chat.x);
        assert_eq!(app.hits.conversations.y, app.hits.chat.y);
        assert!(app.hits.conversations.height > app.hits.chat.height);
        assert_eq!(app.hits.prompt.x, app.hits.chat.x);
        assert!(app.hits.prompt.y >= app.hits.chat.y + app.hits.chat.height);
        assert_eq!(app.hits.prompt.height, BOX_HEIGHT);
        assert_eq!(app.focus, Focus::Prompt);
    }

    #[test]
    fn model_picker_uses_the_display_name() {
        let mut app = app();
        app.apply_models(vec![
            stream::RemoteModel {
                id: "general".to_string(),
                name: "General".to_string(),
            },
            stream::RemoteModel {
                id: "knowledge".to_string(),
                name: "Knowledge".to_string(),
            },
        ]);
        app.models_open = true;
        app.handle_key(KeyEvent::new(KeyCode::Down, KeyModifiers::NONE));
        assert_eq!(app.model_id(), "knowledge");
        let screen = text_of(&draw(&mut app, 100, 30));
        assert!(screen.contains("[Model: Knowledge]"), "{screen}");
    }

    #[test]
    fn submit_keeps_separate_conversations() {
        let mut app = app();
        app.focus = Focus::Prompt;
        for ch in "alpha".chars() {
            app.handle_key(KeyEvent::new(KeyCode::Char(ch), KeyModifiers::NONE));
        }
        app.handle_key(KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        app.handle_key(KeyEvent::new(KeyCode::Char('n'), KeyModifiers::CONTROL));
        assert_eq!(app.conversations.len(), 2);
        assert!(app.active().messages.is_empty());
        assert_eq!(app.conversations[0].title, "alpha");
        assert!(app.conversations[0].messages[0].content.contains("alpha"));
        app.active = 0;
        let screen = text_of(&draw(&mut app, 80, 24));
        assert!(screen.contains("[You] "), "{screen}");
        assert!(screen.contains("alpha"), "{screen}");
    }

    #[test]
    fn conversations_reload_from_the_store() {
        let dir = std::env::temp_dir().join(format!("chatao-app-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("conversations.json");

        let mut app = app();
        app.store_path = Some(path.clone());
        for ch in "remember this".chars() {
            app.handle_key(KeyEvent::new(KeyCode::Char(ch), KeyModifiers::NONE));
        }
        app.handle_key(KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        app.handle_key(KeyEvent::new(KeyCode::Char('n'), KeyModifiers::CONTROL));
        for ch in "draft".chars() {
            app.handle_key(KeyEvent::new(KeyCode::Char(ch), KeyModifiers::NONE));
        }
        app.save_store();

        let mut restored = App::new();
        restored.store_path = Some(path);
        restored.restore();
        assert_eq!(restored.conversations.len(), 2);
        assert_eq!(restored.conversations[0].title, "remember this");
        assert_eq!(
            restored.conversations[0].messages[0].content,
            "remember this"
        );
        assert_eq!(restored.conversations[0].messages[0].role, Role::You);
        assert_eq!(restored.active, 1);
        assert_eq!(restored.active().input, "draft");
        assert_eq!(restored.active().cursor, 5);
        assert_eq!(restored.next_conversation, 3);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn done_without_deltas_leaves_the_reply_unchanged() {
        let mut app = app();
        app.conversations[0].messages.push(Message {
            role: Role::Ai,
            content: "Hello".to_string(),
            speaker: "General".to_string(),
            sent_at: "2026-12-04 18:00".to_string(),
        });
        let (tx, rx) = mpsc::channel();
        tx.send(stream::StreamMsg::Done).unwrap();
        app.chat = Some(ChatStream {
            rx,
            conversation: 0,
            message: 0,
        });
        app.drain();
        assert_eq!(app.conversations[0].messages[0].content, "Hello");
        assert!(app.chat.is_none());
    }

    #[test]
    fn default_model_comes_from_config() {
        let mut app = app();
        app.config.default_model = "knowledge".to_string();
        assert_eq!(app.model_id(), "knowledge");
        app.apply_models(vec![
            stream::RemoteModel {
                id: "general".to_string(),
                name: "General".to_string(),
            },
            stream::RemoteModel {
                id: "knowledge".to_string(),
                name: "Knowledge".to_string(),
            },
        ]);
        assert_eq!(app.model_id(), "knowledge");
    }

    #[test]
    fn shift_enter_inserts_a_newline_without_a_second_prompt_mark() {
        let mut app = app();
        app.handle_key(KeyEvent::new(KeyCode::Char('a'), KeyModifiers::NONE));
        app.handle_key(KeyEvent::new(KeyCode::Char('j'), KeyModifiers::CONTROL));
        app.handle_key(KeyEvent::new(KeyCode::Char('b'), KeyModifiers::NONE));
        assert_eq!(app.active().input, "a\nb");
        let screen = text_of(&draw(&mut app, 80, 24));
        assert!(screen.contains(">> a"), "{screen}");
        assert!(!screen.contains(">> b"), "{screen}");
    }
}
