import telegram
from telegram.ext import Updater, CommandHandler, MessageHandler, filters
from flask import Flask, request, jsonify
import threading
import sqlite3

# Replace YOUR_BOT_TOKEN with your actual bot token
TOKEN = "YOUR_BOT_TOKEN"

app = Flask(__name__)
bot = telegram.Bot(token=TOKEN)

DATABASE_NAME = 'company_info.db'

def init_db():
    conn = sqlite3.connect(DATABASE_NAME)
    cursor = conn.cursor()
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS organizations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            type TEXT NOT NULL,
            info TEXT NOT NULL
        )
    ''')
    # Insert some sample data if the table is empty
    cursor.execute("INSERT OR IGNORE INTO organizations (id, name, type, info) VALUES (?, ?, ?, ?)", (1, 'My Company', 'Company', 'We are a leading tech company specializing in AI solutions.'))
    cursor.execute("INSERT OR IGNORE INTO organizations (id, name, type, info) VALUES (?, ?, ?, ?)", (2, 'Local University', 'School', 'A prestigious university known for its engineering programs.'))
    conn.commit()
    conn.close()

def get_organization_info(query):
    conn = sqlite3.connect(DATABASE_NAME)
    cursor = conn.cursor()
    cursor.execute("SELECT name, type, info FROM organizations WHERE name LIKE ? OR type LIKE ? OR info LIKE ?",
                   (f'%{query}%', f'%{query}%', f'%{query}%'))
    result = cursor.fetchone()
    conn.close()
    return result

def start(update, context):
    context.bot.send_message(chat_id=update.effective_chat.id, text="Hello! I'm your bot. Try saying 'hi' or asking about a company/school.")

def send_message_command(update, context):
    chat_id = update.effective_chat.id
    message = "This is some information from your bot!"
    context.bot.send_message(chat_id=chat_id, text=message)

def handle_message(update, context):
    text = update.message.text.lower()
    if "hi" in text or "hello" in text:
        info = get_organization_info('company') # You can modify this query to be more dynamic
        if info:
            response_message = f"Hello there! Here's some information about {info[0]} ({info[1]}): {info[2]}"
        else:
            response_message = "Hello! I don't have specific information right now, but I can help with other things."
        context.bot.send_message(chat_id=update.effective_chat.id, text=response_message)

@app.route('/send', methods=['POST'])
def send_telegram_message():
    data = request.get_json()
    chat_id = data.get('chat_id')
    message = data.get('message')

    if not chat_id or not message:
        return jsonify({'error': 'chat_id and message are required'}), 400

    try:
        bot.send_message(chat_id=chat_id, text=message)
        return jsonify({'status': 'Message sent successfully!'}), 200
    except Exception as e:
        return jsonify({'error': str(e)}), 500

def run_telegram_bot():
    updater = Updater(TOKEN, use_context=True)
    dp = updater.dispatcher

    dp.add_handler(CommandHandler("start", start))
    dp.add_handler(CommandHandler("send_message", send_message_command))
    dp.add_handler(MessageHandler(filters.TEXT & (~filters.COMMAND), handle_message))

    updater.start_polling()
    updater.idle()

if __name__ == "__main__":
    init_db()
    telegram_thread = threading.Thread(target=run_telegram_bot)
    telegram_thread.start()
    app.run(port=5000)