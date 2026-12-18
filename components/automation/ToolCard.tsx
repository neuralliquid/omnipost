import React from 'react';
import Image from 'next/image';
import { AutomationTool } from '../../types/automation';
import styles from '../../styles/Automation.module.css';

interface ToolCardProps {
  tool: AutomationTool;
  onSelect: (id: string) => void;
}

/**
 * Component for displaying an individual automation tool card
 */
const ToolCard: React.FC<ToolCardProps> = ({ tool, onSelect }) => {
  return (
    <div className={styles.toolCard}>
      <div className={styles.toolImage}>
        <Image
          src={tool.imageUrl}
          alt={`${tool.name} illustration`}
          fill
          sizes="(max-width: 768px) 100vw, 250px"
          className="object-contain"
          // Fallback if images don't exist yet
          onError={e => {
            e.currentTarget.style.display = 'none';
          }}
        />
      </div>
      <h4>
        {/* A real button, stretched over the card by CSS, so the whole card works for keyboard,
            screen reader and pointer alike. */}
        <button type="button" className={styles.toolCardButton} onClick={() => onSelect(tool.id)}>
          {tool.name}
        </button>
      </h4>
      <p>{tool.description}</p>
      <ul>
        <li>
          <strong>Input:</strong> {tool.inputs[0]}
        </li>
        <li>
          <strong>Processing:</strong> {tool.processing}
        </li>
        <li>
          <strong>Output:</strong> {tool.outputs[0]}
        </li>
      </ul>
      <p>{tool.implementation}</p>
    </div>
  );
};

export default ToolCard;
