require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const cors = require('cors');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const app = express();
const port = process.env.PORT || 5000;

// Load and verify environment variables
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is not defined in environment variables');
}

// Initialize Telegram bot with the token
const bot = new TelegramBot(token, { polling: true });

// Initialize Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-pro" });

// In-memory storage for conversation history (for demonstration purposes)
const conversationHistory = {};

// MongoDB Connection
const mongoUri = process.env.MONGODB_URI;
if (!mongoUri) {
    throw new Error('MONGODB_URI is not defined in environment variables');
}

mongoose.connect(mongoUri)
  .then(() => console.log('Connected to MongoDB'))
  .catch(err => console.error('Could not connect to MongoDB...', err));

// Mongoose Schema and Model
const organizationSchema = new mongoose.Schema({
  name: String,
  type: String,
  info: String,
});

const Organization = mongoose.model('Organization', organizationSchema);

// Initialize database with sample data
async function initDb() {
  const count = await Organization.countDocuments();
  if (count === 0) {
    await Organization.insertMany([
      { name: 'My Company', type: 'Company', info: 'We are a leading tech company specializing in AI solutions.' },
      { name: 'Local University', type: 'School', info: 'A prestigious university known for its engineering programs.' },
    ]);
    console.log('Sample data inserted into MongoDB');
  }
}
initDb();

app.use(cors());
app.use(express.json());

// API Routes for testing MongoDB operations
app.get('/api/organizations', async (req, res) => {
  try {
    const organizations = await Organization.find();
    res.json(organizations);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/organizations', async (req, res) => {
  try {
    const organization = new Organization(req.body);
    await organization.save();
    res.status(201).json(organization);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.put('/api/organizations/:id', async (req, res) => {
  try {
    const organization = await Organization.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true }
    );
    if (!organization) {
      return res.status(404).json({ error: 'Organization not found' });
    }
    res.json(organization);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/api/organizations/:id', async (req, res) => {
  try {
    const organization = await Organization.findByIdAndDelete(req.params.id);
    if (!organization) {
      return res.status(404).json({ error: 'Organization not found' });
    }
    res.json({ message: 'Organization deleted successfully' });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Telegram bot message handler
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const userText = msg.text ? msg.text.toLowerCase() : '';

  // Ignore commands like /send_message
  if (userText.startsWith('/')) {
    return;
  }

  try {
    // Step 1: Use Gemini to interpret the user's query and suggest a MongoDB filter
    const filterPrompt = `Given the following user query, suggest a MongoDB filter (JSON object) to retrieve relevant organizations from a collection with 'name', 'type', and 'info' fields. If no specific filter is implied, return an empty JSON object. Examples:
    User: "Show me companies"
    Filter: { "type": "Company" }
    User: "Universities in the area"
    Filter: { "type": "School" }
    User: "Tell me about My Company"
    Filter: { "name": "My Company" }
    User: "All organizations"
    Filter: {}
    User: "${msg.text}"
    Filter:`;

    const filterResult = await model.generateContent(filterPrompt);
    const filterResponse = await filterResult.response;
    const filterText = filterResponse.text();

    let mongoFilter = {};
    try {
      mongoFilter = JSON.parse(filterText.replace(/```json\n|\n```/g, '').trim());
    } catch (parseError) {
      console.error("Error parsing Gemini's filter suggestion:", parseError);
      // Fallback to a broader search if Gemini's output is not valid JSON
      mongoFilter = { $or: [{ name: { $regex: msg.text, $options: 'i' } }, { type: { $regex: msg.text, $options: 'i' } }, { info: { $regex: msg.text, $options: 'i' } }] };
    }

    // Step 2: Fetch relevant data from MongoDB
    const organizations = await Organization.find(mongoFilter);

    // Step 3: Construct a prompt for Gemini to generate a natural language response
    let geminiChatPrompt = `The user asked: "${msg.text}".\n\n`;

    if (organizations.length > 0) {
      geminiChatPrompt += "Here is some relevant information from the database:\n";
      organizations.forEach(org => {
        geminiChatPrompt += `- Name: ${org.name}, Type: ${org.type}, Info: ${org.info}\n`;
      });
      geminiChatPrompt += "\nBased on the user's question and the provided information, please provide a helpful and concise answer. If the information is not directly relevant, state that you couldn't find specific details but offer general assistance.";
    } else {
      geminiChatPrompt += "No specific information was found in the database related to this query.\n\n";
      geminiChatPrompt += "Please provide a helpful and concise answer to the user's question. If you cannot answer, politely state that you don't have the information.";
    }

    // Step 4: Send the comprehensive prompt to Gemini for a natural language response
    const chatResult = await model.generateContent(geminiChatPrompt);
    const chatResponse = await chatResult.response;
    const finalBotReply = chatResponse.text();

    // Step 5: Send Gemini's response back to the user via Telegram
    bot.sendMessage(chatId, finalBotReply);

  } catch (error) {
    console.error('Error processing Telegram message with Gemini:', error);
    bot.sendMessage(chatId, 'Sorry, I encountered an error trying to get that information or generate a response.');
  }
});

// Express API endpoint to send messages via Telegram bot
app.post('/send', async (req, res) => {
  const { chatId, message } = req.body;

  if (!chatId || !message) {
    return res.status(400).json({ error: 'chatId and message are required' });
  }

  try {
    await bot.sendMessage(chatId, message);
    res.json({ status: 'Message sent successfully!' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Express API endpoint to get all organizations
app.get('/organizations', async (req, res) => {
  try {
    const organizations = await Organization.find();
    res.json(organizations);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Express API endpoint to get data with Gemini
app.post('/get-data-with-gemini', async (req, res) => {
  const { query } = req.body;

  if (!query) {
    return res.status(400).json({ error: 'Query is required' });
  }

  try {
    // Use Gemini to interpret the query and suggest a MongoDB filter
    const prompt = `Given the following user query, suggest a MongoDB filter (JSON object) to retrieve relevant organizations from a collection with 'name', 'type', and 'info' fields. If no specific filter is implied, return an empty JSON object. Examples:
    User: "Show me companies"
    Filter: { "type": "Company" }
    User: "Universities in the area"
    Filter: { "type": "School" }
    User: "Tell me about My Company"
    Filter: { "name": "My Company" }
    User: "All organizations"
    Filter: {}
    User: "${query}"
    Filter:`;

    const result = await model.generateContent(prompt);
    const response = await result.response;
    const text = response.text();

    let mongoFilter = {};
    try {
      mongoFilter = JSON.parse(text.replace(/```json\n|\n```/g, '').trim());
    } catch (parseError) {
      console.error("Error parsing Gemini's filter suggestion:", parseError);
      // Fallback to a broader search if Gemini's output is not valid JSON
      mongoFilter = { $or: [{ name: { $regex: query, $options: 'i' } }, { type: { $regex: query, $options: 'i' } }, { info: { $regex: query, $options: 'i' } }] };
    }

    const organizations = await Organization.find(mongoFilter);
    res.json(organizations);

  } catch (error) {
    console.error('Error getting data with Gemini:', error);
    res.status(500).json({ error: error.message });
  }
});

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
